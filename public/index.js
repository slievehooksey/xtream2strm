const xtreamServerInput = document.getElementById('xtreamServerInput');
const usernameInput = document.getElementById('usernameInput');
const passwordInput = document.getElementById('passwordInput');
const vodPathInput = document.getElementById('vodPathInput');
const seriesPathInput = document.getElementById('seriesPathInput');

getOptions();

function showAlert(message, type = 'success') {
  const alertContainer = document.getElementById('alertContainer');
  alertContainer.innerHTML = `
    <div class="alert alert-${type} alert-dismissible fade show" role="alert">
      ${message}
      <button type="button" class="btn-close" data-bs-dismiss="alert" aria-label="Close"></button>
    </div>`;
  setTimeout(() => {
    alertContainer.innerHTML = '';
  }, 4000);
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

$('#moviesTable').bootstrapTable({
  columns: [
    { field: 'subscribed', checkbox: true },
    { field: 'stream_icon', title: 'Poster', formatter: imageFormatter, searchable: false, width: 90 },
    { field: 'name', title: 'Title', sortable: true },
    { field: 'rating_5based', title: 'Rating', formatter: ratingFormatter, searchable: false, sortable: true }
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
    { field: 'last_modified', title: 'Updated', searchable: false, sortable: true, formatter: epochFormatter }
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
