import {promisify} from 'node:util';
import {BackupConfig, cleanup, makeBackup, statBackup, uploadBackup} from './backup.js';
import {ping, shutdown} from './database.js';
import {balance, expenses, NFSNConfig, resourceUsage, siteStorageUsage} from './stats.js';
import {WebhookClient} from 'discord.js';

const wait = promisify(setTimeout);

async function doBackup(config: BackupConfig, webhook: WebhookClient): Promise<void> {
	await cleanup(config);
	await webhook.send('Starting backup...');
	await makeBackup(config);
	const {dump, archive, encrypted} = await statBackup(config);
	await webhook.send(`Backup created (${dump}M database, ${archive}M archive, ${encrypted}M encrypted). Uploading...`);
	await uploadBackup(config);
}

async function restartDatabase(emergencyContact: string, webhook: WebhookClient): Promise<void> {
	await webhook.send('Restarting database...');
	await shutdown();
	for (let i = 0; i < 18; ++i) {
		await wait(5000);
		if (await ping()) {
			await webhook.send('Database restarted!');
			return;
		}
	}
	await webhook.send(`Database did not restart after 90 seconds. ${emergencyContact} you should look into this!`);
}

async function reportStats(config: NFSNConfig, webhook: WebhookClient): Promise<void> {
	const allExpenses = await expenses(config);
	await webhook.send(`Statistics for yesterday:
- **Current balance:** $${await balance(config)}
- **Expenses:**
${allExpenses
	.map(e => `  - **${e.description}:** $${-e.cash}`)
	.join('\n')}
  - **Total:** ${allExpenses.map(e => -e.cash).reduce((a, b) => a + b, 0)}
- **Site resource usage:** ${await resourceUsage(config)} RAUs
- **Site storage usage:** ${await siteStorageUsage(config)}MiB`);
}

async function main() {
	const {nfsn, backup, emergencyContact, webhookUrl} = require('../config.json');
	const webhook = new WebhookClient({
		url: webhookUrl,
	});
	let failed = false;
	try {
		await doBackup(backup, webhook);
	} catch (error) {
		console.error(error);
		failed = true;
		await webhook.send('Unknown error while making the backup.');
	} finally {
		try {
			await cleanup(backup);
		} catch {
			// Whatever...
		}
	}
	await wait(10000);
	try {
		await restartDatabase(emergencyContact, webhook);
	} catch (error) {
		console.error(error);
		failed = true;
		await webhook.send('Unknown error while restarting the database.');
	}
	await wait(10000);
	try {
		await reportStats(nfsn, webhook);
	} catch (error) {
		console.error(error);
		failed = true;
		await webhook.send('Unknown error while retrieving statistics.');
	}
	webhook.destroy();
	process.exit(failed ? 1 : 0);
}

main();
