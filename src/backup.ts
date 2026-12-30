import {createReadStream, createWriteStream} from 'node:fs';
import {copyFile, mkdir, readdir, rm, stat} from 'node:fs/promises';
import {ChildProcess, execFile, spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {Storage} from 'megajs';

const exec = promisify(execFile);

const promisifyProcess = (process: ChildProcess): Promise<void> =>
	new Promise((resolve, reject) =>
		process.once('exit', code =>
			code === 0 ?
				resolve(undefined) :
				reject(new Error(`child process exited with code ${code}`))))

export interface BackupConfig {
	directory: string;
	archiveFile: string;
	encryptedFile: string;
	passphrase: string;
	avatarDirectory: string;
	databaseName: string;
	email: string;
	password: string;
}

export async function makeBackup(config: BackupConfig): Promise<void> {
	await mkdir(config.directory);
	await mkdir(`${config.directory}/avatars`);
	for (const file of await readdir(config.avatarDirectory)) {
		await copyFile(`${config.avatarDirectory}/${file}`, `${config.directory}/avatars/${file}`);
	}
	const databaseDump = createWriteStream(`${config.directory}/dump.sql`);
	await new Promise(resolve => databaseDump.once('open', resolve));
	await promisifyProcess(spawn('mariadb-dump', [
		'--single-transaction',
		'--databases', config.databaseName,
	], {
		stdio: ['pipe', databaseDump, 'pipe'],
	}));
	await exec('tar', [
		'-czf', config.archiveFile,
		'-C', config.directory,
		'.'
	]);
	const gpgProcess = spawn('gpg', [
		'--symmetric',
		'--batch',
		'--yes',
		'--passphrase-fd', '0',
		'-o', config.encryptedFile,
		config.archiveFile,
	]);
	gpgProcess.stdin.write(`${config.passphrase}\n`);
	gpgProcess.stdin.end();
	await promisifyProcess(gpgProcess);
}

async function fileSizeMiB(file: string): Promise<number> {
	return Math.round((await stat(file)).size / 1024 / 1024);
}

export const statBackup = async (config: BackupConfig) => ({
	dump: await fileSizeMiB(`${config.directory}/dump.sql`),
	archive: await fileSizeMiB(config.archiveFile),
	encrypted: await fileSizeMiB(config.encryptedFile),
});

export async function uploadBackup(config: BackupConfig): Promise<void> {
	const storage = new Storage({
		email: config.email,
		password: config.password,
	});
	await storage.ready;
	const today = new Date().toJSON().split('T')[0];
	const readStream = createReadStream(config.encryptedFile);
	const writeStream = storage.root.upload({
		allowUploadBuffering: true,
		name: `backup-${today}.tar.gz.gpg`,
	} as any);
	readStream.pipe(writeStream);
	await new Promise(resolve => writeStream.once('complete', resolve));
	readStream.close();
	const backupFiles = storage.filter(file => file.name!.startsWith('backup-'));
	const toDelete = backupFiles
		.toSorted((f1, f2) => f1.name!.localeCompare(f2.name!))
		.slice(0, -3);
	for (const file of toDelete) {
		await file.delete(true);
	}
}

export async function cleanup(config: BackupConfig): Promise<void> {
	// Sometimes NFSN just errors out when deleting files or directories and
	// since this operation isn't particularly important let's just ignore.
	try {
		await rm(config.directory, {
			force: true,
			recursive: true,
		});
	} catch {}
	try {
		await rm(config.archiveFile, {
			force: true,
		});
	} catch {}
	try {
		await rm(config.encryptedFile, {
			force: true,
		});
	} catch {}
}
