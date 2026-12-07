import { exec } from 'node:child_process';
import { promisify } from 'node:util';

const execAsync = promisify(exec);

export async function shutdown(): Promise<void> {
	await execAsync('mariadb-admin shutdown');
}

export async function ping(): Promise<boolean> {
	try {
		await execAsync('mariadb-admin ping --connect-timeout=1');
		return true;
	} catch {
		return false;
	}
}
