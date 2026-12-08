const fs = require('node:fs');
const path = require('node:path');
const axios = require('axios');
const { pipeline } = require('node:stream/promises');
const { Transform } = require('node:stream');

const STALL_TIMEOUT_MS = 60000;

// Strips characters that are illegal in filenames and leading dots (blocks ".." traversal).
const safeName = (name) =>
    (name || '').replace(/[/\\?%*:|"<>]/g, '').replace(/^\.+/, '').trim() || 'unnamed';

/**
 * Looks at a file's header bytes and returns the extension it should have
 * (mkv, webm, mp4, m4v, mov, avi, flv, wmv, mpg, ts, m2ts), or null if unrecognised.
 */
function detectExtension(file) {
    let buf;
    try {
        const fd = fs.openSync(file, 'r');
        try {
            buf = Buffer.alloc(512);
            buf = buf.subarray(0, fs.readSync(fd, buf, 0, 512, 0));
        } finally {
            fs.closeSync(fd);
        }
    } catch {
        return null;
    }
    const ascii = (start, end) => buf.toString('latin1', start, end);

    if (buf.length >= 4 && buf.readUInt32BE(0) === 0x1a45dfa3) {
        return ascii(0, 64).includes('webm') ? 'webm' : 'mkv'; // EBML: Matroska or WebM
    }
    if (ascii(4, 8) === 'ftyp') {
        const brand = ascii(8, 12);
        if (brand === 'qt  ') return 'mov';
        if (brand === 'M4V ') return 'm4v';
        return 'mp4';
    }
    if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'AVI ') return 'avi';
    if (ascii(0, 3) === 'FLV') return 'flv';
    if (buf.length >= 4 && buf.readUInt32BE(0) === 0x3026b275) return 'wmv'; // ASF
    if (buf.length >= 4 && buf.readUInt32BE(0) === 0x000001ba) return 'mpg'; // MPEG program stream
    if (buf.length >= 389 && buf[4] === 0x47 && buf[196] === 0x47 && buf[388] === 0x47) return 'm2ts';
    if (buf.length >= 377 && buf[0] === 0x47 && buf[188] === 0x47 && buf[376] === 0x47) return 'ts';
    return null;
}

const VIDEO_EXTENSIONS = ['mkv', 'mp4', 'webm', 'm4v', 'mov', 'avi', 'ts', 'm2ts', 'mpg', 'flv', 'wmv'];

const withExtension =(file, ext) => file.slice(0, file.length - path.extname(file).length) + `.${ext}`;

/**
 * Persistent download queue with a configurable number of concurrent downloads.
 * Items are persisted via `storage` (node-storage) under the key "downloads".
 * Credentials are never stored on items; the URL is built from current options when a download starts.
 */
function createDownloadManager({ getOptions, storage }) {
    let items = storage.get('downloads') ?? [];
    let seq = items.reduce((max, i) => Math.max(max, i.id), 0);
    const active = new Map(); // id -> { controller }

    // Anything that was mid-download when the process stopped resumes from its .part file.
    for (const item of items) {
        if (item.status === 'downloading') item.status = 'queued';
        // One-off tidy of titles saved with the repeated "Show - S01E01 - Show - S01E01 - ..." prefix.
        item.title = item.title.replace(/^(.+? - S\d{2}E\d{2}) - \1/, '$1');
    }

    const persist = () => storage.put('downloads', items);

    // Earlier versions saved files under the provider's "container_extension" (often ".vod").
    // Give any finished ".vod" file the extension its contents say it should have.
    let renamed = 0;
    for (const item of items) {
        if (item.status !== 'done' || path.extname(item.destPath).toLowerCase() !== '.vod') continue;
        if (!fs.existsSync(item.destPath)) {
            // The file may already have been renamed (e.g. by hand). Adopt it only if the size
            // matches what we downloaded, so we never point at an unrelated file.
            const adopted = item.total && VIDEO_EXTENSIONS
                .map((e) => withExtension(item.destPath, e))
                .find((p) => fs.existsSync(p) && fs.statSync(p).size === item.total);
            if (adopted) {
                item.destPath = adopted;
                renamed++;
            }
            continue;
        }
        const ext = detectExtension(item.destPath);
        if (!ext) continue;
        const target = withExtension(item.destPath, ext);
        if (fs.existsSync(target)) {
            console.warn(`Not renaming "${item.destPath}": "${target}" already exists`);
            continue;
        }
        try {
            fs.renameSync(item.destPath, target);
            item.destPath = target;
            renamed++;
        } catch (err) {
            console.error(`Could not rename "${item.destPath}":`, err.message);
        }
    }
    if (renamed) {
        console.log(`Renamed ${renamed} finished download(s) from .vod to their real extension`);
        persist();
    }

    function buildUrl(item) {
        const o = getOptions();
        return `${o.xtreamServer}/${item.type}/${o.username}/${o.password}/${item.remoteId}.${item.ext}`;
    }

    function maxConcurrent() {
        const n = parseInt(getOptions().maxConcurrentDownloads, 10);
        return Number.isFinite(n) && n >= 1 ? n : 2;
    }

    function pump() {
        const o = getOptions();
        if (!o.xtreamServer || !o.username || !o.password) return;
        for (const item of items) {
            if (active.size >= maxConcurrent()) break;
            if (item.status === 'queued' && !active.has(item.id)) start(item);
        }
    }

    function start(item) {
        const controller = new AbortController();
        active.set(item.id, { controller });
        item.status = 'downloading';
        item.error = null;
        persist();
        run(item, controller).finally(() => {
            active.delete(item.id);
            persist();
            pump();
        });
    }

    async function run(item, controller) {
        const part = `${item.destPath}.part`;
        let lastData = Date.now();
        const watchdog = setInterval(() => {
            if (Date.now() - lastData > STALL_TIMEOUT_MS) controller.abort(new Error('Download stalled'));
        }, 10000);

        try {
            fs.mkdirSync(path.dirname(item.destPath), { recursive: true });
            let response;
            let offset = 0;
            for (let attempt = 0; attempt < 2; attempt++) {
                offset = fs.existsSync(part) ? fs.statSync(part).size : 0;
                response = await axios({
                    method: 'get',
                    url: buildUrl(item),
                    responseType: 'stream',
                    headers: offset > 0 ? { Range: `bytes=${offset}-` } : {},
                    signal: controller.signal,
                    validateStatus: (s) => s < 400 || s === 416
                });
                if (response.status !== 416) break;
                // Stale/oversized partial file: discard it and start again.
                response.data.destroy();
                fs.rmSync(part, { force: true });
                offset = 0;
                response = null;
            }
            if (!response) throw new Error('Server rejected resume request');

            const resumed = response.status === 206;
            if (!resumed) offset = 0; // server ignored Range; restart from scratch
            const length = parseInt(response.headers['content-length'], 10);
            item.bytes = offset;
            item.total = Number.isFinite(length) ? offset + length : null;

            const counter = new Transform({
                transform(chunk, _enc, cb) {
                    lastData = Date.now();
                    item.bytes += chunk.length;
                    cb(null, chunk);
                }
            });
            await pipeline(
                response.data,
                counter,
                fs.createWriteStream(part, { flags: resumed ? 'a' : 'w' }),
                { signal: controller.signal }
            );

            if (item.total && item.bytes < item.total) {
                throw new Error(`Incomplete download (${item.bytes} of ${item.total} bytes)`);
            }
            // Name the file by what it really is, not what the provider claims. item.ext is left alone
            // because it is still needed to build the provider URL on retry.
            const detected = detectExtension(part);
            if (detected && path.extname(item.destPath).slice(1).toLowerCase() !== detected) {
                item.destPath = withExtension(item.destPath, detected);
            }
            fs.renameSync(part, item.destPath);
            item.status = 'done';
            item.finishedAt = Date.now();
        } catch (err) {
            if (item.status === 'cancelled' || !items.includes(item)) {
                fs.rmSync(part, { force: true });
            } else {
                item.status = 'error';
                item.error = (controller.signal.reason && controller.signal.reason.message) || err.message;
                console.error(`Download failed for "${item.title}":`, item.error);
            }
        } finally {
            clearInterval(watchdog);
        }
    }

    /** entry: { key, type: 'movie'|'series', remoteId, ext, title, destPath } */
    function enqueue(entry) {
        const existing = items.find((i) => i.key === entry.key);
        if (existing) {
            if (existing.status === 'queued' || existing.status === 'downloading') return 'skipped';
            if (existing.status === 'done' && fs.existsSync(existing.destPath)) return 'skipped';
            Object.assign(existing, entry, { status: 'queued', bytes: 0, total: null, error: null });
            persist();
            pump();
            return 'added';
        }
        items.push({
            id: ++seq,
            ...entry,
            status: 'queued',
            bytes: 0,
            total: null,
            error: null,
            addedAt: Date.now()
        });
        persist();
        pump();
        return 'added';
    }

    function cancel(id) {
        const item = items.find((i) => i.id === id);
        if (!item) return false;
        if (item.status === 'queued') {
            item.status = 'cancelled';
            fs.rmSync(`${item.destPath}.part`, { force: true });
        } else if (item.status === 'downloading') {
            item.status = 'cancelled';
            active.get(id)?.controller.abort();
        }
        persist();
        return true;
    }

    function retry(id) {
        const item = items.find((i) => i.id === id);
        if (!item || (item.status !== 'error' && item.status !== 'cancelled')) return false;
        item.status = 'queued';
        item.error = null;
        persist();
        pump();
        return true;
    }

    function remove(id) {
        const item = items.find((i) => i.id === id);
        if (!item) return false;
        if (item.status === 'downloading') active.get(id)?.controller.abort();
        items = items.filter((i) => i !== item);
        fs.rmSync(`${item.destPath}.part`, { force: true });
        persist();
        return true;
    }

    function clearFinished() {
        const before = items.length;
        items = items.filter((i) => i.status !== 'done' && i.status !== 'cancelled');
        persist();
        return before - items.length;
    }

    const list = () => items.map(({ id, key, type, title, destPath, status, bytes, total, error }) =>
        ({ id, key, type, title, destPath, status, bytes, total, error }));

    return { enqueue, cancel, retry, remove, clearFinished, list, pump };
}

module.exports = { createDownloadManager, safeName, detectExtension };
