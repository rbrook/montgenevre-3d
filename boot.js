// Loaded before Godot. Two jobs: keep the big files between visits, and know who is looking.

// --- files: each is kept in the browser until its content changes (version.json lists the hashes)
const mapFiles = (() => {
	const realFetch = window.fetch.bind(window);
	const BIG = ['index.wasm', 'index.pck', 'terrain.pck'];
	const attempt = (f) => { try { return f(); } catch { return null; } };

	const texture = attempt(() => {  // the graphics chip reads one of the two formats
		const gl = document.createElement('canvas').getContext('webgl2');
		const s3tc = !!gl.getExtension('WEBGL_compressed_texture_s3tc');
		gl.getExtension('WEBGL_lose_context')?.loseContext();
		return s3tc ? 's3tc' : 'etc2';
	}) || 'etc2';
	const actual = (name) => (name === 'terrain.pck' ? `terrain-${texture}.pck` : name);

	const versions = realFetch(`version.json?t=${Date.now()}`, { cache: 'no-store' })
		.then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status))))
		.then((v) => { attempt(() => localStorage.setItem('skiFiles', JSON.stringify(v))); return v; })
		.catch(() => attempt(() => JSON.parse(localStorage.getItem('skiFiles'))) || {});
	const store = window.caches ? caches.open('ski3d').catch(() => null) : Promise.resolve(null);

	async function keep(response, name, url, hash) {
		const cache = await store;
		if (!cache) return;
		const data = await response.arrayBuffer();
		const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
		const got = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
		if (!got.startsWith(hash)) return;  // the server still had the previous version: don't keep it
		for (const old of await cache.keys()) {
			if (new URL(old.url).pathname.endsWith(`/${name}`)) await cache.delete(old);
		}
		await cache.put(url, new Response(data, { headers: {
			'Content-Type': name.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream' } }));
	}

	async function load(file) {
		const name = actual(file);
		const info = (await versions)[name];
		if (!info) return realFetch(name);
		const url = new URL(`${name}?v=${info.hash}`, location.href).href;
		const cache = await store;
		const saved = cache && await cache.match(url).catch(() => null);
		if (saved) return saved;
		const response = await realFetch(url, { cache: 'no-cache' });
		if (response.ok && cache) keep(response.clone(), name, url, info.hash).catch(() => {});  // full disk: just not kept
		return response;
	}

	window.fetch = (what, options) => (BIG.includes(what) ? load(what) : realFetch(what, options));
	return {
		realFetch,
		sizes: () => versions.then((v) => Object.fromEntries(
			BIG.filter((f) => v[actual(f)]).map((f) => [f, v[actual(f)].size]))),
	};
})();

// --- who is looking: Telegram's signed proof, or a key this browser got by pairing with the bot
const skiAuth = (() => {
	const SERVER = 'https://ski.oref.live';
	const proof = new URLSearchParams(location.hash.slice(1)).get('tgWebAppData') || '';
	const memory = {};  // when the browser refuses storage
	const get = (k) => { try { return localStorage.getItem(k); } catch { return memory[k] || null; } };
	const set = (k, v) => {
		try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { memory[k] = v; }
	};
	const post = (path, body) => mapFiles.realFetch(SERVER + path,
		{ method: 'POST', body, headers: { 'Content-Type': 'text/plain' }, cache: 'no-store' });
	let box = null;
	let timer = 0;

	function show(build) {
		box?.remove();
		box = document.createElement('div');
		box.id = 'connect';
		box.dir = 'rtl';
		box.style.cssText = 'position:fixed;inset:0;margin:auto;width:min(340px,88vw);height:fit-content;'
			+ 'max-height:94vh;overflow:auto;box-sizing:border-box;background:#111827;color:#fff;border-radius:14px;'
			+ 'padding:20px;z-index:20;font:17px/1.45 sans-serif;text-align:center;box-shadow:0 4px 24px #000a';
		const add = (tag, text, css = '') => {
			const e = document.createElement(tag);
			e.textContent = text;
			e.style.cssText = css;
			box.append(e);
			return e;
		};
		build(add);
		const x = add('button', 'ביטול', 'margin-top:14px;padding:8px 18px;border:0;border-radius:8px;'
			+ 'background:#374151;color:#fff;font:inherit');
		x.onclick = () => { set('skiPair', null); close(); };
		document.body.append(box);
	}

	function close() {
		clearTimeout(timer);
		box?.remove();
		box = null;
	}

	const YELLOW = 'display:block;width:100%;box-sizing:border-box;margin-top:12px;padding:12px;border:0;'
		+ 'border-radius:8px;background:#ffd60a;color:#111;font:inherit;font-weight:700;text-decoration:none';

	function failed(text) {
		clearTimeout(timer);
		set('skiPair', null);
		show((add) => {
			add('div', text);
			add('button', 'לנסות שוב', YELLOW).onclick = connect;
		});
	}

	async function qr(link, place) {
		if (!window.qrcode) {
			await new Promise((done, fail) => {
				const s = document.createElement('script');
				s.src = 'qr.js';
				s.onload = done;
				s.onerror = fail;
				document.head.append(s);
			});
		}
		const code = qrcode(0, 'M');
		code.addData(link);
		code.make();
		const img = document.createElement('img');
		img.src = code.createDataURL(6, 24);
		img.alt = 'QR';
		img.style.cssText = 'width:min(230px,60vw);border-radius:8px;image-rendering:pixelated';
		place.append(img);
	}

	function ask(pair) {
		const phone = /iPhone|Android.*Mobile/.test(navigator.userAgent);
		show((add) => {
			add('div', 'התחברות דרך טלגרם', 'font-weight:700;font-size:20px;margin-bottom:8px');
			add('div', phone ? 'הבוט ייפתח בטלגרם. מאשרים שם, וחוזרים לכאן.' : 'סורקים בטלפון, ומאשרים בבוט בטלגרם.');
			if (!phone) qr(pair.link, add('div', '', 'margin:12px 0 4px')).catch(() => {});
			const a = add('a', phone ? 'פתיחת הבוט' : 'או: פתיחת טלגרם במכשיר הזה', phone ? YELLOW
				: 'display:block;margin-top:8px;color:#9cc2ff');
			a.href = pair.link;
			a.target = '_blank';
			a.rel = 'noopener';
			add('div', 'לוודא שבבוט מופיע אותו מספר:', 'margin-top:14px');
			add('div', pair.number, 'font-size:34px;font-weight:700;letter-spacing:6px;direction:ltr');
		});
		wait(pair);
	}

	function wait(pair) {
		clearTimeout(timer);
		timer = setTimeout(async () => {
			let r = null;
			try { r = await post('/pair/status', pair.secret); } catch { /* offline for a moment */ }
			if (!box) return;
			if (r?.status === 200) {
				set('skiKey', (await r.json()).key);
				set('skiPair', null);
				close();
			} else if (r?.status === 404) {
				failed('הבקשה נדחתה או שפג תוקפה.');
			} else {
				wait(pair);
			}
		}, 2000);
	}

	async function connect() {
		try {
			const r = await post('/pair', '');
			if (!r.ok) throw new Error(r.status);
			const pair = await r.json();
			set('skiPair', JSON.stringify(pair));
			ask(pair);
		} catch {
			failed('אין כרגע חיבור לשרת. הוא זמין רק מישראל, צרפת ואיטליה.');
		}
	}

	// a phone may drop this page while Telegram is open: carry on where we stopped
	const resume = () => {
		let pair = null;
		try { pair = JSON.parse(get('skiPair')); } catch { /* damaged: start over */ }
		if (pair && !proof && !get('skiKey')) ask(pair);
	};
	if (document.body) resume(); else document.addEventListener('DOMContentLoaded', resume);

	return {
		credential: () => proof || (get('skiKey') ? `key:${get('skiKey')}` : ''),
		forget: () => set('skiKey', null),
		connect,
	};
})();
window.skiAuth = skiAuth;

// --- inside Telegram only: its Mini App script, and no closing the map by dragging down
if (location.hash.includes('tgWebAppData=')) {
	const s = document.createElement('script');
	s.src = 'https://telegram.org/js/telegram-web-app.js';
	s.onload = () => {
		const app = Telegram.WebApp;
		app.ready();
		app.expand();
		if (app.isVersionAtLeast('7.7')) app.disableVerticalSwipes();
	};
	document.head.append(s);
}

// --- a spot on the map: the card with its share buttons, and links that open the map there (#at=lat,lon)
window.skiShare = (() => {
	let handled = null;   // the link already shown
	let removed = false;  // ✕ was pressed on the card
	const spot = () => (/^#at=(-?\d{1,2}\.\d+,-?\d{1,3}\.\d+)$/.exec(decodeURIComponent(location.hash)) || [])[1] || '';

	/** For the map to ask now and then: 'remove', a newly opened 'lat,lon', or ''. */
	function take() {
		if (removed) { removed = false; return 'remove'; }
		let at = '';
		try { at = spot(); } catch { /* a damaged link */ }
		if (at === (handled || '')) return '';
		handled = at;
		return at;
	}

	async function copy(text) {
		try { await navigator.clipboard.writeText(text); return true; } catch { /* the older way below */ }
		const t = document.createElement('textarea');
		t.value = text;
		t.style.cssText = 'position:fixed;opacity:0';
		document.body.append(t);
		t.select();
		let done = false;
		try { done = document.execCommand('copy'); } catch { /* reported by the caller */ }
		t.remove();
		return done;
	}

	function card({ title, lines, at }) {
		document.getElementById('card')?.remove();
		const link = `${location.origin}${location.pathname}#at=${at}`;
		const text = ['ניפגש כאן:', ...lines].join('\n');
		const telegram = window.Telegram?.WebApp?.initData ? window.Telegram.WebApp : null;
		const box = document.createElement('div');
		box.id = 'card';
		box.dir = 'rtl';
		box.style.cssText = 'position:fixed;left:12px;right:12px;bottom:28px;max-width:380px;margin:auto;'
			+ 'background:#111827;color:#fff;border-radius:12px;padding:14px 16px;z-index:10;'
			+ 'font:17px/1.4 sans-serif;box-shadow:0 4px 18px #0008';
		const add = (tag, content, css) => {
			const e = document.createElement(tag);
			e.textContent = content;
			e.style.cssText = css;
			box.append(e);
			return e;
		};
		const BUTTON = 'display:inline-block;margin:10px 0 0 10px;padding:9px 14px;border:0;border-radius:8px;'
			+ 'background:#ffd60a;color:#111;text-decoration:none;font:inherit;font-weight:700';
		add('div', title, 'font-weight:700;font-size:19px;margin-left:30px');
		for (const line of lines) add('div', line, '');
		if (navigator.share) {
			add('button', 'שיתוף', BUTTON).onclick = () => navigator.share({ text, url: link }).catch(() => {});
		} else {
			const both = encodeURIComponent(`${text}\n${link}`);
			const targets = [['WhatsApp', `https://wa.me/?text=${both}`, 'openLink'],
				['Telegram', `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(text)}`,
					'openTelegramLink']];
			for (const [name, url, opener] of targets) {
				const a = add('a', name, BUTTON);
				a.href = url;
				a.target = '_blank';
				a.rel = 'noopener';
				if (telegram) a.onclick = (e) => { e.preventDefault(); telegram[opener](url); };
			}
		}
		const c = add('button', 'העתקת קישור', BUTTON);
		c.onclick = async () => { c.textContent = await copy(link) ? 'הועתק ✓' : 'ההעתקה נכשלה'; };
		const x = add('button', '✕', 'position:absolute;top:8px;left:10px;background:none;border:0;color:#fff;font-size:20px');
		x.onclick = () => { removed = true; box.remove(); };
		document.body.append(box);
	}

	return { take, card };
})();
