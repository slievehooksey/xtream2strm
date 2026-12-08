const xtreamServerInput = document.getElementById('xtreamServerInput');
const usernameInput = document.getElementById('usernameInput');
const passwordInput = document.getElementById('passwordInput');
const vodPathInput = document.getElementById('vodPathInput');
const seriesPathInput = document.getElementById('seriesPathInput');
const downloadMoviesPathInput = document.getElementById('downloadMoviesPathInput');
const downloadSeriesPathInput = document.getElementById('downloadSeriesPathInput');
const maxConcurrentInput = document.getElementById('maxConcurrentInput');
const channelsServerInput = document.getElementById('channelsServerInput');

let hlsPlayer = null;

getOptions();

// Cleanup video player when player modal closes
document.getElementById('playerModal').addEventListener('hidden.bs.modal', () => {
    const player = document.getElementById('webVideoPlayer');
    if (hlsPlayer) {
        hlsPlayer.destroy();
        hlsPlayer = null;
    }
    player.pause();
    player.src = '';
});

function showAlert(message, type = 'success') {
  const alertContainer = document.getElementById('alertContainer');
  alertContainer.innerHTML = `
    <div class="alert alert-${type} alert-dismissible fade show" role="alert">
      ${message}
      <button type="button" class="btn-close" data-bs-dismiss="alert" aria-label="Close"></button>
    </div>`;
  setTimeout(() => { alertContainer.innerHTML = ''; }, 4000);
}

function getOptions() {
  fetch('../options', { method: 'GET' })
    .then(response => response.json())
    .then(jsonData => {
      xtreamServerInput.value = jsonData.xtreamServer || '';
      usernameInput.value = jsonData.username || '';
      passwordInput.value = jsonData.password || '';
      vodPathInput.value = jsonData.vodPath || '';
      seriesPathInput.value = jsonData.seriesPath || '';
      downloadMoviesPathInput.value = jsonData.downloadMoviesPath || '';
      downloadSeriesPathInput.value = jsonData.downloadSeriesPath || '';
      maxConcurrentInput.value = jsonData.maxConcurrentDownloads || 2;
      channelsServerInput.value = jsonData.channelsServer || '';
    })
    .catch(err => console.error("Error loading settings:", err));
}

function saveOptions() {
  const optionsBody = {
    xtreamServer: xtreamServerInput.value,
    username: usernameInput.value,
    password: passwordInput.value,
    vodPath: vodPathInput.value,
    seriesPath: seriesPathInput.value,
    downloadMoviesPath: downloadMoviesPathInput.value,
    downloadSeriesPath: downloadSeriesPathInput.value,
    maxConcurrentDownloads: maxConcurrentInput.value,
    channelsServer: channelsServerInput.value
  };
  fetch('../options', {
    method: 'POST',
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(optionsBody)
  })
  .then(async response => {
    const text = await response.text();
    if (!response.ok) throw new Error(text);
    showAlert('Configuration saved successfully!');
  })
  .catch(err => showAlert(`Error saving configuration: ${escapeHtml(err.message)}`, 'danger'));
}

const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const imageFormatter = (value) => {
  return value ? `<img src='${value}' class="img-thumbnail" style="max-width: 80px;">` : '';
};

const ratingFormatter = (value, row, index) => {
  const type = row.series_id ? "series" : "movie";
  return `<input id="${type}_${index}_rating" value="${parseFloat(value) || 0}" type="text" class="rating-stars" data-theme="krajee-svg" data-min=0 data-max=5 data-step=0.1 data-size="sm" title="${parseFloat(value) || 0} stars">`;
};

const movieActionFormatter = (value, row) => {
  return `
    <div class="btn-group btn-group-sm">
      <button class="btn btn-outline-info" onclick="openDetails('movie', '${row.stream_id}')">Details</button>
      <button class="btn btn-outline-warning" data-dl="movie" data-id="${row.stream_id}" data-key="movie:${row.stream_id}">⬇ Download</button>
      <button class="btn btn-outline-success" onclick="playMediaDirect('/stream-proxy?url=' + encodeURIComponent('${xtreamServerInput.value}/movie/${usernameInput.value}/${passwordInput.value}/${row.stream_id}.${row.container_extension || 'mp4'}'), '${row.name.replace(/'/g, "\'")}')">▶ Play</button>
    </div>
  `;
};

const seriesActionFormatter = (value, row) => {
  return `
    <div class="btn-group btn-group-sm">
      <button class="btn btn-outline-info" onclick="openDetails('series', '${row.series_id}')">Episodes & Details</button>
      <button class="btn btn-outline-warning" data-dl="series" data-id="${row.series_id}">⬇ Download all</button>
    </div>
  `;
};

const dateStringFormatter = (value) => {
  try {
    return value ? new Date(value).toLocaleDateString() : '';
  } catch {
    return '';
  }
};

const epochFormatter = (value) => {
  try {
    return value ? new Date(parseInt(value, 10) * 1000).toLocaleDateString() : '';
  } catch {
    return '';
  }
};

function subMovies(stream_id, action) {
  fetch('../movies/strm', {
    method: 'POST',
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ stream_id, action })
  })
  .then(response => response.text())
  .then(msg => showAlert(`.strm Movie file ${action === 'subscribe' ? 'created' : 'removed'}: ${msg}`))
  .catch(() => showAlert('Error updating movie .strm file', 'danger'));
}

function subSeries(series_id, action) {
  fetch('../series/strm', {
    method: 'POST',
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ series_id, action })
  })
  .then(response => response.text())
  .then(msg => showAlert(`.strm Series files ${action === 'subscribe' ? 'created' : 'removed'}: ${msg}`))
  .catch(() => showAlert('Error updating series .strm files', 'danger'));
}

function getMovies() {
  showSection('moviesContainer');
  $('#moviesTable').bootstrapTable('refresh', { url: '../movies' });
}

function getSeries() {
  showSection('seriesContainer');
  $('#seriesTable').bootstrapTable('refresh', { url: '../series' });
}

function showSection(id) {
  ['moviesContainer', 'seriesContainer', 'downloadsContainer'].forEach(c =>
    document.getElementById(c).classList.toggle('d-none', c !== id));
  if (id !== 'downloadsContainer') stopDownloadsPolling();
  hideConfigPanel();
}

// Collapse the configuration form (the toggle button reopens it); on mobile also close the drawer.
function hideConfigPanel() {
  bootstrap.Collapse.getOrCreateInstance(document.getElementById('configPanel'), { toggle: false }).hide();
  const drawer = bootstrap.Offcanvas.getInstance(document.getElementById('sidebarMenu'));
  if (drawer) drawer.hide();
}

// ---- Downloads ----
let downloadsTimer = null;

function getDownloads() {
  showSection('downloadsContainer');
  loadDownloads();
  stopDownloadsPolling();
  downloadsTimer = setInterval(loadDownloads, 2000);
}

function stopDownloadsPolling() {
  if (downloadsTimer) clearInterval(downloadsTimer);
  downloadsTimer = null;
}

const formatBytes = (n) => {
  if (!n) return '0 MB';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i > 1 ? 1 : 0)} ${units[i]}`;
};

const statusBadge = {
  queued: 'secondary', downloading: 'info', done: 'success', error: 'danger', cancelled: 'dark'
};

function loadDownloads() {
  fetch('../downloads').then(r => r.json()).then(items => {
    const body = document.getElementById('downloadsBody');
    if (!items.length) {
      body.innerHTML = '<tr><td colspan="4" class="text-secondary text-center py-4">Nothing queued. Use ⬇ Download on a movie, series, season or episode.</td></tr>';
      return;
    }
    body.innerHTML = items.slice().reverse().map(i => {
      const pct = i.status === 'done' ? 100 : (i.total ? Math.min(100, Math.round(i.bytes / i.total * 100)) : 0);
      const size = i.total ? `${formatBytes(i.bytes)} / ${formatBytes(i.total)}` : (i.bytes ? formatBytes(i.bytes) : '');
      const canCancel = i.status === 'queued' || i.status === 'downloading';
      const canRetry = i.status === 'error' || i.status === 'cancelled';
      return `<tr>
        <td><div>${escapeHtml(i.title)}</div><small class="text-secondary">${escapeHtml(i.destPath)}</small></td>
        <td>
          <div class="progress" style="height: 6px"><div class="progress-bar" style="width:${pct}%"></div></div>
          <small class="text-secondary">${size}</small>
        </td>
        <td><span class="badge text-bg-${statusBadge[i.status] || 'secondary'}">${i.status}</span>
          ${i.error ? `<div class="small text-danger">${escapeHtml(i.error)}</div>` : ''}</td>
        <td class="text-end text-nowrap">
          ${canCancel ? `<button class="btn btn-sm btn-outline-secondary" data-dl-act="cancel" data-id="${i.id}">Cancel</button>` : ''}
          ${canRetry ? `<button class="btn btn-sm btn-outline-warning" data-dl-act="retry" data-id="${i.id}">Retry</button>` : ''}
          <button class="btn btn-sm btn-outline-danger" data-dl-act="remove" data-id="${i.id}">Remove</button>
        </td></tr>`;
    }).join('');
  }).catch(err => console.error('Error loading downloads:', err));
}

// Reflect the queue state on any download buttons that carry a data-key (details modal, movie rows).
function markDownloadStates(root = document) {
  fetch('../downloads').then(r => r.json()).then(items => {
    const byKey = new Map(items.map(i => [i.key, i]));
    root.querySelectorAll('[data-dl][data-key]').forEach(btn => {
      const item = byKey.get(btn.dataset.key);
      if (!item) return;
      btn.textContent = item.status === 'done' ? '✓ Downloaded' : item.status === 'error' ? 'Retry download' : '✓ Queued';
      btn.disabled = item.status !== 'error';
    });
  }).catch(() => {});
}

document.addEventListener('click', (e) => {
  const dlBtn = e.target.closest('[data-dl]');
  if (dlBtn) return queueDownload(dlBtn);

  const actBtn = e.target.closest('[data-dl-act]');
  if (!actBtn) return;
  const { dlAct, id } = actBtn.dataset;
  let request;
  if (dlAct === 'clear') request = fetch('../downloads-clear', { method: 'POST' });
  else if (dlAct === 'remove') request = fetch(`../downloads/${id}`, { method: 'DELETE' });
  else request = fetch(`../downloads/${id}/${dlAct}`, { method: 'POST' });
  request.then(loadDownloads).catch(() => showAlert('Download action failed', 'danger'));
});

function queueDownload(btn) {
  const { dl, id, season, ep } = btn.dataset;
  let body;
  if (dl === 'movie') body = { type: 'movie', stream_id: id };
  else if (dl === 'series') body = { type: 'series', series_id: id };
  else if (dl === 'season') body = { type: 'series', series_id: id, seasons: [season] };
  else body = { type: 'series', series_id: id, episode_ids: [ep] };

  const original = btn.textContent;
  btn.disabled = true;
  fetch('../downloads', {
    method: 'POST',
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  })
  .then(async response => {
    const text = await response.text();
    if (!response.ok) throw new Error(text);
    const { added, skipped } = JSON.parse(text);
    showAlert(`Queued ${added} download${added === 1 ? '' : 's'}${skipped ? ` (${skipped} already queued or downloaded)` : ''}.`);
    if (dl === 'movie' || dl === 'episode') btn.textContent = '✓ Queued';
    else { btn.textContent = original; btn.disabled = false; }
    if (btn.closest('#detailsModal')) markDownloadStates(document.getElementById('detailsModal'));
  })
  .catch(err => {
    btn.textContent = original;
    btn.disabled = false;
    showAlert(`Could not queue download: ${escapeHtml(err.message)}`, 'danger');
  });
}

// Media Details Modal Handler
function openDetails(type, id) {
  const modalBody = document.getElementById('detailsModalBody');
  modalBody.innerHTML = `
    <div class="text-center py-5">
      <div class="spinner-border text-info" role="status">
        <span class="visually-hidden">Loading...</span>
      </div>
    </div>`;
  const detailsModal = new bootstrap.Modal(document.getElementById('detailsModal'));
  detailsModal.show();

  const endpoint = type === 'movie' ? `../movies/info/${id}` : `../series/info/${id}`;
  fetch(endpoint)
    .then(res => res.json())
    .then(data => {
      if (type === 'movie') {
        const info = data.info || {};
        const movieData = data.movie_data || {};
        const streamUrl = `/stream-proxy?url=${encodeURIComponent(`${xtreamServerInput.value}/movie/${usernameInput.value}/${passwordInput.value}/${movieData.stream_id}.${movieData.container_extension || 'mp4'}`)}`;

        modalBody.innerHTML = `
          <div class="row g-3">
            <div class="col-md-4 text-center">
              <img src="${info.movie_image || ''}" class="img-fluid rounded shadow" alt="Poster">
            </div>
            <div class="col-md-8">
              <h4 class="mb-2">${info.name || movieData.name || 'Movie Details'}</h4>
              <p class="text-muted mb-2"><strong>Genre:</strong> ${info.genre || 'N/A'} | <strong>Rating:</strong> ⭐ ${info.rating || 'N/A'}</p>
              <p class="text-muted mb-2"><strong>Director:</strong> ${info.director || 'N/A'} | <strong>Cast:</strong> ${info.cast || 'N/A'}</p>
              <p class="text-muted mb-3"><strong>Release Date:</strong> ${info.releasedate || 'N/A'}</p>
              <p class="mb-3">${info.plot || 'No description available.'}</p>
              <button class="btn btn-success" onclick="bootstrap.Modal.getInstance(document.getElementById('detailsModal')).hide(); playMediaDirect('${streamUrl}', '${(info.name || 'Movie').replace(/'/g, "\'")}')">▶ Play Movie in Browser</button>
              <button class="btn btn-outline-warning ms-1" data-dl="movie" data-id="${movieData.stream_id}" data-key="movie:${movieData.stream_id}">⬇ Download</button>
            </div>
          </div>`;
      } else {
        const info = data.info || {};
        const episodes = data.episodes || {};

        let seasonsTabsHTML = '<ul class="nav nav-tabs mb-3" id="seasonTabs" role="tablist">';
        let seasonsContentHTML = '<div class="tab-content" id="seasonTabsContent">';

        const seasonNumbers = Object.keys(episodes);
        seasonNumbers.forEach((seasonNum, idx) => {
          const isActive = idx === 0 ? 'active' : '';
          seasonsTabsHTML += `
            <li class="nav-item" role="presentation">
              <button class="nav-link ${isActive}" id="season-${seasonNum}-tab" data-bs-toggle="tab" data-bs-target="#season-${seasonNum}" type="button" role="tab">Season ${seasonNum}</button>
            </li>`;

          seasonsContentHTML += `
            <div class="tab-pane fade show ${isActive}" id="season-${seasonNum}" role="tabpanel">
              <div class="text-end mb-2">
                <button class="btn btn-sm btn-outline-warning" data-dl="season" data-id="${id}" data-season="${seasonNum}">⬇ Download season ${seasonNum}</button>
              </div>
              <div class="list-group list-group-flush">`;

          episodes[seasonNum].forEach(ep => {
            const epUrl = `/stream-proxy?url=${encodeURIComponent(`${xtreamServerInput.value}/series/${usernameInput.value}/${passwordInput.value}/${ep.id}.${ep.container_extension || 'mp4'}`)}`;
            seasonsContentHTML += `
              <div class="list-group-item bg-dark text-white d-flex justify-content-between align-items-center border-secondary">
                <div>
                  <strong>E${ep.episode_num}: ${ep.title || 'Episode ' + ep.episode_num}</strong>
                  ${ep.info && ep.info.plot ? `<br><small class="text-muted">${ep.info.plot}</small>` : ''}
                </div>
                <button class="btn btn-sm btn-outline-success ms-2" onclick="bootstrap.Modal.getInstance(document.getElementById('detailsModal')).hide(); playMediaDirect('${epUrl}', '${(info.name + ' - S' + seasonNum + 'E' + ep.episode_num).replace(/'/g, "\'")}')">▶ Play</button>
                <button class="btn btn-sm btn-outline-warning ms-1 text-nowrap" data-dl="episode" data-id="${id}" data-ep="${ep.id}" data-key="episode:${ep.id}">⬇ Download</button>
              </div>`;
          });

          seasonsContentHTML += `</div></div>`;
        });

        seasonsTabsHTML += '</ul>';
        seasonsContentHTML += '</div>';

        modalBody.innerHTML = `
          <div class="row g-3">
            <div class="col-md-3 text-center">
              <img src="${info.cover || ''}" class="img-fluid rounded shadow mb-3" alt="Cover">
            </div>
            <div class="col-md-9">
              <h4 class="mb-2">${info.name || 'Series Details'}</h4>
              <p class="text-muted mb-2"><strong>Genre:</strong> ${info.genre || 'N/A'} | <strong>Rating:</strong> ⭐ ${info.rating || 'N/A'}</p>
              <p class="mb-3">${info.plot || 'No description available.'}</p>
              <button class="btn btn-sm btn-outline-warning mb-3" data-dl="series" data-id="${id}">⬇ Download entire series</button>
              ${seasonsTabsHTML}
              ${seasonsContentHTML}
            </div>
          </div>`;
      }
      markDownloadStates(modalBody);
    })
    .catch(err => {
      modalBody.innerHTML = `<div class="alert alert-danger">Failed to load media details: ${err.message}</div>`;
    });
}

// In-Browser Video Player Trigger
function playMediaDirect(streamUrl, title) {
  document.getElementById('playerModalLabel').innerText = title || 'Web Player';
  const playerModal = new bootstrap.Modal(document.getElementById('playerModal'));
  playerModal.show();

  const video = document.getElementById('webVideoPlayer');
  
  if (streamUrl.includes('.m3u8') && Hls.isSupported()) {
    if (hlsPlayer) hlsPlayer.destroy();
    hlsPlayer = new Hls();
    hlsPlayer.loadSource(streamUrl);
    hlsPlayer.attachMedia(video);
    hlsPlayer.on(Hls.Events.MANIFEST_PARSED, () => video.play());
  } else {
    video.src = streamUrl;
    video.play();
  }
}

$('#moviesTable').bootstrapTable({
  columns: [
    { field: 'subscribed', checkbox: true },
    { field: 'stream_icon', title: 'Poster', formatter: imageFormatter, searchable: false, width: 90 },
    { field: 'name', title: 'Title', sortable: true },
    { field: 'rating_5based', title: 'Rating', formatter: ratingFormatter, searchable: false, sortable: true },
    { field: 'actions', title: 'Actions', formatter: movieActionFormatter, searchable: false }
  ],
  pagination: true,
  sidePagination: 'server',
  search: true,
  checkboxHeader: false,
  onLoadSuccess: initialiseRatings,
  onCheck: (row) => subMovies(row.stream_id, 'subscribe'),
  onUncheck: (row) => subMovies(row.stream_id, 'unsubscribe')
});

$('#seriesTable').bootstrapTable({
  columns: [
    { field: 'subscribed', checkbox: true },
    { field: 'cover', title: 'Poster', formatter: imageFormatter, searchable: false, width: 90 },
    { field: 'name', title: 'Title', sortable: true },
    { field: 'rating_5based', title: 'Rating', formatter: ratingFormatter, searchable: false, sortable: true },
    { field: 'releaseDate', title: 'Release Date', searchable: false, sortable: true, formatter: dateStringFormatter },
    { field: 'last_modified', title: 'Updated', searchable: false, sortable: true, formatter: epochFormatter },
    { field: 'actions', title: 'Actions', formatter: seriesActionFormatter, searchable: false }
  ],
  pagination: true,
  sidePagination: 'server',
  search: true,
  checkboxHeader: false,
  onLoadSuccess: initialiseRatings,
  onCheck: (row) => subSeries(row.series_id, 'subscribe'),
  onUncheck: (row) => subSeries(row.series_id, 'unsubscribe')
});

function initialiseRatings() {
  markDownloadStates(document.getElementById('moviesContainer'));
  $('.rating-stars').rating({
    'displayOnly': true,
    'showCaption': false,
    'showCaptionAsTitle': true
  });
}
