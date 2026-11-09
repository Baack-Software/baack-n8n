'use strict';

/** A node, as n8n errors want one. */
const NODE = {
	id: 'node-1',
	name: 'Baack',
	type: '@baack-software/n8n-nodes-baack.baack',
	typeVersion: 1,
	position: [0, 0],
	parameters: {},
};

/**
 * A fake Baack API for n8n's `httpRequestWithAuthentication`: `routes` answers `METHOD path` (path without the base
 * URL or query) with `{ status, body, headers }`, a function of the request, or a list consumed in order. Every request
 * is recorded in `calls`.
 */
function fakeApi(routes) {
	const calls = [];
	const send = async (options) => {
		const url = new URL(options.url);
		const key = `${options.method} ${url.pathname}`;
		calls.push({
			key,
			method: options.method,
			path: url.pathname,
			qs: options.qs,
			body: options.body,
			options,
		});
		let route = routes[key];
		if (Array.isArray(route)) route = route.length > 1 ? route.shift() : route[0];
		if (typeof route === 'function') route = route(options, calls);
		if (route instanceof Error) throw route;
		if (!route)
			return { statusCode: 404, headers: {}, body: { apiCode: 'NOT_FOUND', detail: key } };
		return { statusCode: route.status ?? 200, headers: route.headers ?? {}, body: route.body };
	};
	return { send, calls };
}

const noPause = async () => {};

module.exports = { NODE, fakeApi, noPause };
