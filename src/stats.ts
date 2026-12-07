import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

const exec = promisify(execFile);

const sha1 = async (text: string) => Array.from(new Uint8Array(
	await crypto.subtle.digest(
		'SHA-1',
		new TextEncoder().encode(text)
	)
)).map(v => v.toString(16).padStart(2, '0')).join('');

export interface NFSNConfig {
	username: string;
	key: string;
	accountId: string;
	siteId: string;
	storageDirectory: string;
}

async function apiCall(
	uri: string,
	config: NFSNConfig,
	method: string = 'GET',
	body: Record<string, string> = {}
): Promise<any> {
	const {username, key} = config;
	const timestamp = Math.floor(Date.now() / 1000);
	const salt = crypto.getRandomValues(new BigUint64Array(1))[0].toString(16).padStart(16, '0');
	const encodedBody = new URLSearchParams(body);
	const bodyHash = await sha1(encodedBody.toString());
	const hash = await sha1(`${username};${timestamp};${salt};${key};${uri};${bodyHash}`);
	const response = await fetch(`https://api.nearlyfreespeech.net${uri}`, {
		body: method === 'GET' ? undefined : encodedBody,
		method,
		headers: {
			'Content-Type': 'application/x-www-form-urlencoded',
			'X-NFSN-Authentication': `${username};${timestamp};${salt};${hash}`,
		}
	});
	if (!response.ok) {
		throw new Error(`Failed to make request to NFSN API: ${response.status}`);
	}
	return response.json();
}

export function balance(config: NFSNConfig): Promise<number> {
	return apiCall(`/account/${config.accountId}/balance`, config);
}

const yesterday = (): string =>
	new Date(Date.now() - 24 * 60 * 60 * 1000).toJSON().split('T')[0];

interface Expenses {
	description: string;
	cash: number;
}

export function expenses(config: NFSNConfig): Promise<Expenses[]> {
	const date = yesterday();
	return apiCall(`/account/${config.accountId}/activity`, config, 'POST', {
		fromDate: date,
		toDate: date,
		activityType: 'expenses',
	});
}

export async function resourceUsage(config: NFSNConfig): Promise<number> {
	const usage = await apiCall(
		`/site/${config.siteId}/resourceUsage`,
		config,
		'POST',
		{
			periods: '1',
		}
	);
	return usage[yesterday()];
}

export async function siteStorageUsage(config: NFSNConfig): Promise<number> {
	const {stdout} = await exec('du', ['-sm', config.storageDirectory]);
	return Number(stdout.split('\t')[0]);
}
