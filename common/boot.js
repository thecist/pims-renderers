const params = new URLSearchParams(location.search);
const target = sessionStorage.getItem('pims.return');
if (
  (params.has('state') || params.has('code') || params.has('error')) &&
  ['/pages/', '/sticky/'].includes(target)
) {
  location.replace(target + location.search);
} else {
  import('/app.js');
}
