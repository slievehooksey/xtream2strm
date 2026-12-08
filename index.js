const express = require("express");
const axios = require("axios");
const Storage = require('node-storage');
const fs = require('node:fs');
const path = require('node:path');
const { createDownloadManager, safeName } = require('./downloads');

const config = new Storage('config/default.json');

let options = {
    xtreamServer: config.get('xtreamServer'),
    username: config.get('username'),
    password: config.get('password'),
    channelsServer: config.get('channelsServer'),
    vodPath: config.get('vodPath'),
    seriesPath: config.get('seriesPath'),
    downloadMoviesPath: config.get('downloadMoviesPath') ?? '',
    downloadSeriesPath: config.get('downloadSeriesPath') ?? '',
    maxConcurrentDownloads: config.get('maxConcurrentDownloads') ?? 2,
    subscribedMovies: config.get('subscribedMovies') ?? [],
    subscribedSeries: config.get('subscribedSeries') ?? [],
    subscribedRefreshInterval: config.get('subscribedRefreshInterval') ?? 21600000
};

const port = process.env.PORT || 80;
const app = express();

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static('public'));
app.use('/assets', express.static('assets'));

let lastRefreshedMovies = 0;
let moviesData = [];
let lastRefreshedSeries = 0;
let seriesData = [];

const sanitizeName = (name) => (name || '').replace(/[/\\?%*:|"<>]/g, '').trim();

app.get('/options', (req, res) => res.json(options));

app.post('/options', (req, res) => {
    let maxConcurrent;
    if (req.body.maxConcurrentDownloads !== undefined) {
        maxConcurrent = parseInt(req.body.maxConcurrentDownloads, 10);
        if (!Number.isInteger(maxConcurrent) || maxConcurrent < 1 || maxConcurrent > 10) {
            return res.status(400).send("maxConcurrentDownloads must be a whole number from 1 to 10");
        }
    }
    options.xtreamServer = req.body.xtreamServer;
    options.username = req.body.username;
    options.password = req.body.password;
    options.vodPath = req.body.vodPath;
    options.seriesPath = req.body.seriesPath;
    config.put('xtreamServer', options.xtreamServer);
    config.put('username', options.username);
    config.put('password', options.password);
    config.put('vodPath', options.vodPath);
    config.put('seriesPath', options.seriesPath);

    // Download settings are optional so older clients that don't send them don't wipe them.
    if (typeof req.body.channelsServer === 'string') {
        options.channelsServer = req.body.channelsServer.trim().replace(/\/+$/, '');
        config.put('channelsServer', options.channelsServer);
    }
    if (typeof req.body.downloadMoviesPath === 'string') {
        options.downloadMoviesPath = req.body.downloadMoviesPath.trim();
        config.put('downloadMoviesPath', options.downloadMoviesPath);
    }
    if (typeof req.body.downloadSeriesPath === 'string') {
        options.downloadSeriesPath = req.body.downloadSeriesPath.trim();
        config.put('downloadSeriesPath', options.downloadSeriesPath);
    }
    if (maxConcurrent !== undefined) {
        options.maxConcurrentDownloads = maxConcurrent;
        config.put('maxConcurrentDownloads', maxConcurrent);
    }
    downloads.pump(); // a higher limit starts waiting items immediately; a lower one applies as running ones finish
    return res.send("success");
});

// ---- Downloads (real files, as opposed to .strm links) ----
const downloads = createDownloadManager({ getOptions: () => options, storage: config });

app.get('/downloads', (req, res) => res.json(downloads.list()));

// Mark movies / series / seasons / episodes for download.
// Movie:   { type: 'movie',  stream_id }
// Series:  { type: 'series', series_id, seasons?: ['1','2'], episode_ids?: ['123'] }
//          (neither seasons nor episode_ids => the whole series)
app.post('/downloads', async (req, res) => {
    if (!options.xtreamServer || !options.username || !options.password) {
        return res.status(400).send("Xtream server settings are not configured");
    }
    try {
        let added = 0, skipped = 0;
        const tally = (result) => (result === 'added' ? added++ : skipped++);

        if (req.body.type === 'movie') {
            if (!options.downloadMoviesPath) return res.status(400).send("Set a Movies download folder first");
            await refreshMovieList();
            const movie = moviesData.find(m => m.stream_id == req.body.stream_id);
            if (!movie) return res.status(404).send("Movie not found");
            const ext = movie.container_extension || 'mp4';
            tally(downloads.enqueue({
                key: `movie:${movie.stream_id}`,
                type: 'movie',
                remoteId: movie.stream_id,
                ext,
                title: movie.name,
                destPath: path.join(options.downloadMoviesPath, `${safeName(movie.name)}.${ext}`)
            }));
        } else if (req.body.type === 'series') {
            if (!options.downloadSeriesPath) return res.status(400).send("Set a Series download folder first");
            const url = `${options.xtreamServer}/player_api.php?username=${options.username}&password=${options.password}&action=get_series_info&series_id=${req.body.series_id}`;
            const info = (await axios.get(url)).data || {};
            await refreshSeriesList();
            const listed = seriesData.find(s => s.series_id == req.body.series_id);
            const seriesName = (listed && listed.name) || (info.info && info.info.name);
            if (!seriesName) return res.status(404).send("Series not found");
            const releaseDate = (listed && listed.releaseDate) || (info.info && info.info.releaseDate);
            const year = releaseDate ? ` (${releaseDate.substring(0, 4)})` : '';
            const seasons = Array.isArray(req.body.seasons) ? req.body.seasons.map(String) : null;
            const episodeIds = Array.isArray(req.body.episode_ids) ? req.body.episode_ids.map(String) : null;

            for (const [season, episodes] of Object.entries(info.episodes || {})) {
                if (seasons && !seasons.includes(String(season))) continue;
                for (const ep of episodes) {
                    if (episodeIds && !episodeIds.includes(String(ep.id))) continue;
                    const ext = ep.container_extension || 'mp4';
                    const code = `S${String(season).padStart(2, '0')}E${String(ep.episode_num).padStart(2, '0')}`;
                    tally(downloads.enqueue({
                        key: `episode:${ep.id}`,
                        type: 'series',
                        remoteId: ep.id,
                        ext,
                        // Some providers already put "Show - S01E01 - " in the episode title; don't repeat it.
                        title: ep.title && ep.title.includes(code)
                            ? ep.title
                            : `${seriesName} - ${code}${ep.title ? ` - ${ep.title}` : ''}`,
                        destPath: path.join(
                            options.downloadSeriesPath,
                            `${safeName(seriesName)}${year}`,
                            `Season ${String(season).padStart(2, '0')}`,
                            `${safeName(seriesName)} - ${code}.${ext}`
                        )
                    }));
                }
            }
        } else {
            return res.status(400).send("type must be 'movie' or 'series'");
        }
        return res.json({ added, skipped });
    } catch (err) {
        console.error("Error queueing downloads:", err.message);
        return res.status(500).send(err.message);
    }
});

app.post('/downloads/:id/cancel', (req, res) =>
    downloads.cancel(parseInt(req.params.id, 10)) ? res.send("ok") : res.status(404).send("not found"));
app.post('/downloads/:id/retry', (req, res) =>
    downloads.retry(parseInt(req.params.id, 10)) ? res.send("ok") : res.status(404).send("not retryable"));
app.delete('/downloads/:id', (req, res) =>
    downloads.remove(parseInt(req.params.id, 10)) ? res.send("ok") : res.status(404).send("not found"));
app.post('/downloads-clear', (req, res) => res.json({ cleared: downloads.clearFinished() }));

app.get('/movies', async (req, res) => {
    if (!options.xtreamServer || !options.username || !options.password) {
        return res.json({ total: 0, rows: [] });
    }
    await refreshMovieList();
    let moviesResult = moviesData || [];
    
    if (req.query.sort && req.query.order) {
        moviesResult.sort((a, b) => {
            const nameA = a[req.query.sort];
            const nameB = b[req.query.sort];
            if (nameA < nameB) return req.query.order === 'asc' ? -1 : 1;
            if (nameA > nameB) return req.query.order === 'asc' ? 1 : -1;
            return 0;
        });
    }

    const search = (req.query.search || '').toLowerCase();
    moviesResult = moviesResult.filter(movie => movie.name.toLowerCase().includes(search));
    const filteredCount = moviesResult.length;
    
    const offset = parseInt(req.query.offset || 0, 10);
    const limit = parseInt(req.query.limit || 10, 10);
    moviesResult = moviesResult.slice(offset, offset + limit);

    for (const movieResult of moviesResult) {
        movieResult.subscribed = options.subscribedMovies.some(movie => movie.stream_id == movieResult.stream_id);
    }

    return res.json({
        total: filteredCount,
        totalNotFiltered: moviesData.length,
        rows: moviesResult
    });
});

app.get('/series', async (req, res) => {
    if (!options.xtreamServer || !options.username || !options.password) {
        return res.json({ total: 0, rows: [] });
    }
    await refreshSeriesList();
    let seriesResult = seriesData || [];

    if (req.query.sort && req.query.order) {
        seriesResult.sort((a, b) => {
            const nameA = a[req.query.sort];
            const nameB = b[req.query.sort];
            if (nameA < nameB) return req.query.order === 'asc' ? -1 : 1;
            if (nameA > nameB) return req.query.order === 'asc' ? 1 : -1;
            return 0;
        });
    }

    const search = (req.query.search || '').toLowerCase();
    seriesResult = seriesResult.filter(series => series.name.toLowerCase().includes(search));
    const filteredCount = seriesResult.length;

    const offset = parseInt(req.query.offset || 0, 10);
    const limit = parseInt(req.query.limit || 10, 10);
    seriesResult = seriesResult.slice(offset, offset + limit);

    for (const seriesResultRow of seriesResult) {
        seriesResultRow.subscribed = options.subscribedSeries.some(series => series.series_id == seriesResultRow.series_id);
    }

    return res.json({
        total: filteredCount,
        totalNotFiltered: seriesData.length,
        rows: seriesResult
    });
});

// Detailed VOD Info
app.get('/movies/info/:id', async (req, res) => {
    if (!options.xtreamServer || !options.username || !options.password) {
        return res.status(400).json({ error: "Missing config options" });
    }
    try {
        const url = `${options.xtreamServer}/player_api.php?username=${options.username}&password=${options.password}&action=get_vod_info&vod_id=${req.params.id}`;
        const response = await axios.get(url);
        res.json(response.data);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// Detailed Series Info (episodes, plot, genres)
app.get('/series/info/:id', async (req, res) => {
    if (!options.xtreamServer || !options.username || !options.password) {
        return res.status(400).json({ error: "Missing config options" });
    }
    try {
        const url = `${options.xtreamServer}/player_api.php?username=${options.username}&password=${options.password}&action=get_series_info&series_id=${req.params.id}`;
        const response = await axios.get(url);
        res.json(response.data);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// Video Proxy for browser streaming with Range header support
app.get('/stream-proxy', async (req, res) => {
    const targetUrl = req.query.url;
    if (!targetUrl) return res.status(400).send("Target stream URL is required");

    try {
        const headers = {};
        if (req.headers.range) {
            headers['Range'] = req.headers.range;
        }

        const response = await axios({
            method: 'get',
            url: targetUrl,
            responseType: 'stream',
            headers: headers
        });

        res.status(response.status);
        Object.keys(response.headers).forEach(header => {
            res.setHeader(header, response.headers[header]);
        });
        res.setHeader('Access-Control-Allow-Origin', '*');

        response.data.pipe(res);
        req.on('close', () => {
            if (response.data && typeof response.data.destroy === 'function') {
                response.data.destroy();
            }
        });
    } catch (error) {
        console.error("Stream Proxy Error:", error.message);
        res.status(502).send("Error streaming media from upstream server");
    }
});

app.post('/movies/strm', async (req, res) => {
    const action = req.body.action;
    switch (action) {
        case "subscribe":
            if (options.subscribedMovies.find(movie => movie.stream_id == req.body.stream_id)) {
                return res.send("already subscribed");
            }
            await refreshMovieList();
            const movie = moviesData.find(movie => movie.stream_id == req.body.stream_id);
            if (!movie) return res.status(404).send("Movie not found");

            try {
                fs.mkdirSync(options.vodPath, { recursive: true });
                const moviePath = path.join(options.vodPath, `${sanitizeName(movie.name)}.strm`);
                const streamUrl = `${options.xtreamServer}/movie/${options.username}/${options.password}/${movie.stream_id}.${movie.container_extension}`;
                fs.writeFileSync(moviePath, streamUrl);

                const movieSubscription = {
                    stream_id: movie.stream_id,
                    path: moviePath
                };
                options.subscribedMovies.push(movieSubscription);
                config.put('subscribedMovies', options.subscribedMovies);
                return res.send("success");
            } catch (err) {
                console.error(err);
                return res.status(500).send(err.message);
            }
        case "unsubscribe":
            const movieIndex = options.subscribedMovies.findIndex(movie => movie.stream_id == req.body.stream_id);
            if (movieIndex < 0) {
                return res.send("subscription not found");
            }
            try {
                if (fs.existsSync(options.subscribedMovies[movieIndex].path)) {
                    fs.unlinkSync(options.subscribedMovies[movieIndex].path);
                }
            } catch (e) {
                console.error("Error removing file:", e);
            }
            options.subscribedMovies.splice(movieIndex, 1);
            config.put('subscribedMovies', options.subscribedMovies);
            return res.send("unsubscribed");
        default:
            return res.send("action was not provided");
    }
});

app.post('/series/strm', async (req, res) => {
    const action = req.body.action;
    switch (action) {
        case "subscribe":
            if (options.subscribedSeries.find(series => series.series_id == req.body.series_id)) {
                return res.send("already subscribed");
            }
            await refreshSeriesList();
            const result = await subscribeToSeries(req.body.series_id);
            return res.send(result);
        case "unsubscribe":
            const seriesIndex = options.subscribedSeries.findIndex(series => series.series_id == req.body.series_id);
            if (seriesIndex < 0) {
                return res.send("subscription not found");
            }
            try {
                const targetPath = options.subscribedSeries[seriesIndex].path;
                if (fs.existsSync(targetPath)) {
                    fs.rmSync(targetPath, { recursive: true, force: true });
                }
            } catch (e) {
                console.error("Error deleting series folder:", e);
            }
            options.subscribedSeries.splice(seriesIndex, 1);
            config.put('subscribedSeries', options.subscribedSeries);
            return res.send("unsubscribed");
        default:
            return res.send("action was not provided");
    }
});

async function subscribeToSeries(series_id) {
    const series = seriesData.find(series => series.series_id == series_id);
    if (!series) return "Series not found";

    const releaseYear = series.releaseDate ? ` (${series.releaseDate.substring(0, 4)})` : '';
    const thisSeriesPath = path.join(options.seriesPath, `${sanitizeName(series.name)}${releaseYear}`);
    await createSeriesFiles(series_id, thisSeriesPath);

    const seriesSubscription = {
        series_id: series.series_id,
        last_modified: series.last_modified,
        path: thisSeriesPath
    };
    options.subscribedSeries.push(seriesSubscription);
    config.put('subscribedSeries', options.subscribedSeries);
    return "success";
}

async function refreshMovieList(force) {
    if (!options.xtreamServer || !options.username || !options.password) return;
    if (lastRefreshedMovies < (Date.now() - 240000) || force) {
        try {
            const url = `${options.xtreamServer}/player_api.php?username=${options.username}&password=${options.password}&action=get_vod_streams`;
            const response = await axios.get(url);
            moviesData = response.data || [];
            lastRefreshedMovies = Date.now();
        } catch (error) {
            console.error("Error refreshing movies:", error.message);
        }
    }
}

async function createSeriesFiles(series_id, seriesPath) {
    try {
        const url = `${options.xtreamServer}/player_api.php?username=${options.username}&password=${options.password}&action=get_series_info&series_id=${series_id}`;
        const response = await axios.get(url);
        const episodesData = response.data ? response.data.episodes : {};

        for (const season in episodesData) {
            const seasonPath = path.join(seriesPath, `Season ${season}`);
            fs.mkdirSync(seasonPath, { recursive: true });

            episodesData[season].forEach((episode) => {
                const epNum = String(episode.episode_num).padStart(2, '0');
                const seasonNum = String(season).padStart(2, '0');
                const epFileName = `S${seasonNum}E${epNum}.strm`;
                const epFilePath = path.join(seasonPath, epFileName);
                const streamUrl = `${options.xtreamServer}/series/${options.username}/${options.password}/${episode.id}.${episode.container_extension}`;
                try {
                    fs.writeFileSync(epFilePath, streamUrl);
                } catch (err) {
                    console.error("Error writing episode file:", err);
                }
            });
        }
        return "success";
    } catch (error) {
        console.error("Error fetching series info:", error.message);
        return error.message;
    }
}

async function refreshSeriesList(force) {
    if (!options.xtreamServer || !options.username || !options.password) return;
    if (lastRefreshedSeries < (Date.now() - 240000) || force) {
        try {
            const url = `${options.xtreamServer}/player_api.php?username=${options.username}&password=${options.password}&action=get_series`;
            const response = await axios.get(url);
            seriesData = response.data || [];
            lastRefreshedSeries = Date.now();
        } catch (error) {
            console.error("Error refreshing series:", error.message);
        }
    }
}

async function updateSubscriptions() {
    if (!options.xtreamServer || !options.username || !options.password) return;
    await refreshSeriesList();
    let updatesOccurred = false;
    for (const subscribedSeries of options.subscribedSeries) {
        const matchedSeries = seriesData.find(series => series.series_id == subscribedSeries.series_id);
        if (matchedSeries && matchedSeries.last_modified > subscribedSeries.last_modified) {
            console.log(`Series ${subscribedSeries.series_id} updated, recreating .strm files...`);
            await createSeriesFiles(subscribedSeries.series_id, subscribedSeries.path);
            subscribedSeries.last_modified = matchedSeries.last_modified;
            config.put('subscribedSeries', options.subscribedSeries);
            updatesOccurred = true;
        }
    }
    if (updatesOccurred && options.channelsServer) {
        console.log("Notifying Channels DVR to scan media...");
        axios.put(`${options.channelsServer}/dvr/scanner/scan`).catch(err => console.error("DVR trigger error:", err.message));
    }
}

downloads.pump(); // resume anything left queued from the previous run
updateSubscriptions();
setInterval(() => {
    updateSubscriptions();
}, options.subscribedRefreshInterval);

app.listen(port, () => {
    console.log(`Xtream2Stream application started on port ${port}`);
});
