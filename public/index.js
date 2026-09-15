const xtreamServerInput = document.getElementById('xtreamServerInput');
const usernameInput = document.getElementById('usernameInput');
const passwordInput = document.getElementById('passwordInput');
const vodPathInput = document.getElementById('vodPathInput');
const seriesPathInput = document.getElementById('seriesPathInput');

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
    })
    .catch(err => console.error("Error loading settings:", err));
}

function saveOptions() {
  const optionsBody = {
    xtreamServer: xtreamServerInput.value,
    username: usernameInput.value,
    password: passwordInput.value,
    vodPath: vodPathInput.value,
    seriesPath: seriesPathInput.value
  };
  fetch('../options', {
    method: 'POST',
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(optionsBody)
  })
  .then(response => response.text())
  .then(() => showAlert('Configuration saved successfully!'))
  .catch(err => showAlert('Error saving configuration.', 'danger'));
}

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
      <button class="btn btn-outline-success" onclick="playMediaDirect('/stream-proxy?url=' + encodeURIComponent('${xtreamServerInput.value}/movie/${usernameInput.value}/${passwordInput.value}/${row.stream_id}.${row.container_extension || 'mp4'}'), '${row.name.replace(/'/g, "\'")}')">▶ Play</button>
    </div>
  `;
};

const seriesActionFormatter = (value, row) => {
  return `
    <button class="btn btn-sm btn-outline-info" onclick="openDetails('series', '${row.series_id}')">Episodes & Details</button>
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
  $('#seriesContainer').addClass('d-none');
  $('#moviesContainer').removeClass('d-none');
  $('#moviesTable').bootstrapTable('refresh', { url: '../movies' });
}

function getSeries() {
  $('#moviesContainer').addClass('d-none');
  $('#seriesContainer').removeClass('d-none');
  $('#seriesTable').bootstrapTable('refresh', { url: '../series' });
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
              ${seasonsTabsHTML}
              ${seasonsContentHTML}
            </div>
          </div>`;
      }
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
  $('.rating-stars').rating({
    'displayOnly': true,
    'showCaption': false,
    'showCaptionAsTitle': true
  });
}
