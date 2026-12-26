import https from 'node:https';

// Instagram and Threads leave the post out of their pages unless the request says it is
// a page visit. fetch() always marks its requests as "cors" and does not let that be
// changed, so these two sites are read with the https module.
const PAGE_VISIT_HOSTS = ['www.instagram.com', 'www.threads.com'];
const PAGE_VISIT_HEADERS = {
	'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
	Accept: 'text/html', 'Sec-Fetch-Mode': 'navigate',
};

const visitPage = (url: string, signal?: AbortSignal | null) => new Promise<Response>((resolve, reject) => {
	const request = https.get(url, { headers: PAGE_VISIT_HEADERS, signal: signal ?? undefined }, response => {
		const chunks: Buffer[] = [];
		response.on('data', (chunk: Buffer) => chunks.push(chunk));
		response.on('error', reject);
		response.on('end', () => {
			const { statusCode = 500, headers } = response;
			// Some other statuses, such as 304, may not have a body at all.
			resolve(new Response(statusCode === 200 ? Buffer.concat(chunks) : null, {
				status: statusCode, headers: headers.location ? { location: headers.location } : {},
			}));
		});
	});
	request.on('error', reject);
});

// Like fetch() with redirect: 'manual', for every site the post readers use.
export const request = (url: string, init?: RequestInit): Promise<Response> =>
	PAGE_VISIT_HOSTS.includes(new URL(url).hostname) ? visitPage(url, init?.signal) : fetch(url, init);
