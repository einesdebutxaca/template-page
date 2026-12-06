// Plays the part of the Eines de Butxaca app for the tool one folder up:
// answers the tool API the way the app does, keeps everyone's data in this
// browser, and checks every operation with the tool's own schema.json and
// validate.js. Each tab is a different person (?person=Joan).
import { Validator } from './vendor/json-schema/index.js';

const PEOPLE = ['Marta', 'Joan', 'Laia', 'Pau'];
const STORAGE_KEY = 'eines-preview';
const params = new URLSearchParams(location.search);
const person = params.get('person') ?? PEOPLE[0];
const me = person.toLowerCase();

const frame = document.getElementById('tool');
const problem = document.getElementById('problem');
document.getElementById('person').textContent = person;
const next = PEOPLE[(PEOPLE.indexOf(person) + 1) % PEOPLE.length];
document.getElementById('another').href = `?person=${encodeURIComponent(next)}`;
document.getElementById('another').textContent = `Open as ${next}`;
document.getElementById('reset').onclick = () => {
	localStorage.removeItem(STORAGE_KEY);
	changed();
	frame.src = frame.src;
};

// Everyone's data, shared by every tab of this browser.
function load() {
	const stored = localStorage.getItem(STORAGE_KEY);
	return stored
		? JSON.parse(stored)
		: { topics: {}, subscribed: {}, ops: [], spaces: {} };
}
function save(state) {
	localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
	changed();
}
const channel = new BroadcastChannel(STORAGE_KEY);
const listeners = new Set();
function changed() {
	channel.postMessage('changed');
	listeners.forEach(listener => listener());
}
channel.onmessage = () => listeners.forEach(listener => listener());

function showProblem(message) {
	problem.textContent = message;
	problem.hidden = false;
	console.warn(message);
}

async function topicConfig(topicType) {
	const response = await fetch(`../topics/${topicType}/topic.json`);
	if (!response.ok) throw new Error(`this tool has no topic type ${topicType}`);
	return response.json();
}

function subscribe(state, topicId, topicType, key) {
	state.topics[topicId] = { topicType, key };
	const mine = (state.subscribed[me] ??= []);
	if (!mine.includes(topicId)) mine.push(topicId);
}

function isPrivate(state, topicId) {
	return state.spaces[topicId] !== undefined;
}

/** Whether `who` may read `op` in the topic: everyone who subscribed, for a
 * public topic; for a private one, whoever was a member when it was written. */
function canRead(state, who, topicId, op) {
	if (!(state.subscribed[who] ?? []).includes(topicId)) return false;
	const space = state.spaces[topicId];
	if (!space) return true;
	const since = space.memberSince[who];
	const until = space.removedAt[who] ?? Infinity;
	return since !== undefined && op.timestamp >= since && op.timestamp < until;
}

function isMember(state, topicId) {
	const space = state.spaces[topicId];
	return Boolean(space?.members[me]);
}

function logsOf(state, topicId) {
	const byAuthor = new Map();
	for (const op of state.ops) {
		if (op.topic !== topicId || !canRead(state, me, topicId, op)) continue;
		const { topic, ...visible } = op;
		if (!byAuthor.has(op.author)) byAuthor.set(op.author, []);
		byAuthor.get(op.author).push(visible);
	}
	return [...byAuthor].map(([author, ops]) => ({ author, ops }));
}

function heads(state, topicId) {
	const inTopic = state.ops.filter(op => op.topic === topicId);
	const referenced = new Set(inTopic.flatMap(op => op.deps));
	return inTopic.filter(op => !referenced.has(op.hash)).map(op => op.hash);
}

/** What validate may look at: only operations the new one depends on, directly
 * or not, as in the app. */
function causalPast(state, deps) {
	const byHash = new Map(state.ops.map(op => [op.hash, op]));
	const reachable = new Map();
	const toVisit = [...deps];
	while (toVisit.length > 0) {
		const op = byHash.get(toVisit.pop());
		if (!op || reachable.has(op.hash)) continue;
		reachable.set(op.hash, op);
		toVisit.push(...op.deps);
	}
	const strip = ({ topic, ...op }) => op;
	return {
		get: hash => (reachable.has(hash) ? strip(reachable.get(hash)) : null),
		getLog: (hash, n) => {
			const newest = reachable.get(hash);
			if (!newest) return [];
			return [...reachable.values()]
				.filter(op => op.author === newest.author && op.timestamp <= newest.timestamp)
				.sort((a, b) => a.timestamp - b.timestamp)
				.slice(-n)
				.map(strip);
		},
	};
}

async function checkWithRules(state, topicType, op) {
	const folder = `../topics/${topicType}/ops/${op.type}`;
	const schemaResponse = await fetch(`${folder}/schema.json`);
	if (!schemaResponse.ok) {
		throw new Error(`topic type ${topicType} has no operation type ${op.type}`);
	}
	const schema = await schemaResponse.json();
	const checked = new Validator(schema, '2020-12', false).validate(op.payload);
	if (!checked.valid) {
		const reasons = checked.errors.map(error => error.error).join('; ');
		throw new Error(`the payload does not match ${folder}/schema.json: ${reasons}`);
	}
	// Loaded fresh each time, so edits to the rules apply at once.
	const { validate } = await import(`${folder}/validate.js?${Date.now()}`);
	const verdict = validate(op, causalPast(state, op.deps));
	if (verdict !== true) {
		throw new Error(`validate.js returned ${JSON.stringify(verdict)} instead of true`);
	}
}

const api = {
	async topic(topicType, key = '') {
		const config = await topicConfig(topicType);
		if (config.private) {
			throw new Error(
				`topic type ${topicType} is private: start one with createSpace, or join one with joinSpace`,
			);
		}
		const state = load();
		const topicId = `${topicType}/${key}`;
		subscribe(state, topicId, topicType, key);
		save(state);
		return topicId;
	},
	async listTopics() {
		const state = load();
		return (state.subscribed[me] ?? []).map(id => ({ id, ...state.topics[id] }));
	},
	async createSpace(topicType) {
		const config = await topicConfig(topicType);
		if (!config.private) throw new Error(`topic type ${topicType} is not private`);
		const state = load();
		const topicId = `${topicType}/space-${crypto.randomUUID()}`;
		state.spaces[topicId] = {
			members: { [me]: 'manage' },
			memberSince: { [me]: Date.now() },
			removedAt: {},
		};
		subscribe(state, topicId, topicType, '');
		save(state);
		return topicId;
	},
	async joinSpace(topicType, topicId) {
		const state = load();
		subscribe(state, topicId, topicType, '');
		save(state);
		return topicId;
	},
	async myKeyBundle() {
		return `key-bundle-of-${me}`;
	},
	async addMember(topicId, keyBundle, access = 'write') {
		const state = load();
		const space = state.spaces[topicId];
		if (space?.members[me] !== 'manage') {
			throw new Error('only members with manage access can add others');
		}
		const member = keyBundle.replace(/^key-bundle-of-/, '');
		space.members[member] = access;
		space.memberSince[member] = Date.now();
		delete space.removedAt[member];
		save(state);
		return member;
	},
	async removeMember(topicId, member) {
		const state = load();
		const space = state.spaces[topicId];
		if (space?.members[me] !== 'manage') {
			throw new Error('only members with manage access can remove others');
		}
		delete space.members[member];
		space.removedAt[member] = Date.now();
		save(state);
	},
	async createOperation(topicId, opType, payload, refs = []) {
		const state = load();
		const topic = state.topics[topicId];
		if (!topic || !(state.subscribed[me] ?? []).includes(topicId)) {
			throw new Error(`there is no topic ${topicId} in this tool`);
		}
		if (isPrivate(state, topicId)) {
			const access = state.spaces[topicId].members[me];
			if (access !== 'write' && access !== 'manage') {
				throw new Error('this person may not write in that private topic');
			}
		}
		const deps = [...new Set([...refs, ...heads(state, topicId)])];
		const op = {
			hash: crypto.randomUUID(),
			author: me,
			timestamp: Date.now(),
			type: opType,
			payload,
			deps,
		};
		await checkWithRules(state, topic.topicType, op);
		state.ops.push({ topic: topicId, ...op });
		save(state);
		return op.hash;
	},
	async profile() {
		return { name: person };
	},
};

// The tool's side of the tool API (__api.js) posts messages to its parent.
const subscriptions = new Map();
function answer(message) {
	frame.contentWindow?.postMessage(message, '*');
}
function watch(subscription, read) {
	const send = () => answer({ kind: 'update', subscription, value: read() });
	listeners.add(send);
	subscriptions.set(subscription, send);
	send();
}
window.addEventListener('message', async event => {
	if (event.source !== frame.contentWindow || event.data?.toolApi !== true) return;
	const message = event.data;
	if (message.kind === 'call') {
		try {
			const call = api[message.method];
			if (!call) throw new Error(`the tool API has no method ${message.method}`);
			answer({ kind: 'result', id: message.id, value: await call(...message.args) });
		} catch (error) {
			showProblem(`${message.method}: ${error.message}`);
			answer({ kind: 'result', id: message.id, error: error.message });
		}
	}
	if (message.kind === 'subscribe') {
		const { subscription, topicId, what } = message;
		watch(subscription, () => {
			const state = load();
			if (what === 'members') {
				if (!isMember(state, topicId)) return [];
				const members = state.spaces[topicId].members;
				return Object.entries(members).map(([member, access]) => ({ member, access }));
			}
			return logsOf(state, topicId);
		});
	}
	if (message.kind === 'unsubscribe') {
		listeners.delete(subscriptions.get(message.subscription));
		subscriptions.delete(message.subscription);
	}
});

// Edits show at once: the tool reloads when one of its main files changes,
// and keeps its data.
const WATCHED = ['../index.html', '../app.js', '../style.css', '../manifest.json'];
let lastSeen;
async function reloadOnChange() {
	const contents = await Promise.all(
		WATCHED.map(file =>
			fetch(file, { cache: 'no-store' })
				.then(response => (response.ok ? response.text() : ''))
				.catch(() => ''),
		),
	);
	const seen = contents.join('\n');
	if (lastSeen !== undefined && seen !== lastSeen) {
		problem.hidden = true;
		frame.src = frame.src;
	}
	lastSeen = seen;
}
setInterval(reloadOnChange, 1000);
reloadOnChange();

frame.src = '../index.html';
