// The sketch forwards only checksum-verified NMEA sentences.
function navigation(line) {
  const f = line.split('*')[0].split(',');
  const missing = '—';
  const utc = value => /^(\d{2})(\d{2})(\d{2})(\.\d+)?$/.test(value || '')
    ? value.replace(/^(..)(..)(..).*$/, '$1:$2:$3') : missing;
  function coordinate(raw, hemisphere) {
    const value = Number(raw);
    if (!raw || !Number.isFinite(value) || !/^[NSEW]$/.test(hemisphere)) return null;
    const degrees = Math.floor(value / 100);
    return ((degrees + (value % 100) / 60) * ('SW'.includes(hemisphere) ? -1 : 1)).toFixed(6);
  }
  if (!line.startsWith('$')) return {};
  switch (f[0].slice(-3)) {
    case 'GGA': {
      const fixed = Number(f[6]) > 0;
      const coords = [coordinate(f[2], f[3]), coordinate(f[4], f[5])];
      return { UTC: utc(f[1]), Fix: fixed ? 'Acquired · quality ' + f[6] : 'Waiting for fix',
        Position: fixed && coords.every(Boolean) ? coords.join(', ') : missing,
        'Satellites used': f[7] ? String(Number(f[7])) : missing,
        Altitude: fixed && f[9] ? f[9] + ' ' + f[10] : missing, HDOP: f[8] || missing };
    }
    case 'RMC':
      return { UTC: utc(f[1]), 'UTC date': /^\d{6}$/.test(f[9] || '') ? f[9].replace(/(..)(..)(..)/, '$1/$2/$3') : missing,
        'Navigation status': f[2] === 'A' ? 'Valid' : 'Void',
        Speed: f[2] === 'A' && f[7] ? f[7] + ' kn' : missing,
        Course: f[2] === 'A' && f[8] ? f[8] + '°' : missing };
    case 'GSV': return { 'Satellites in view': f[3] ? String(Number(f[3])) : missing };
    case 'GSA': return { Dimension: ({1:'No fix',2:'2D',3:'3D'})[f[2]] || missing,
      PDOP: f[15] || missing, VDOP: f[17] || missing };
    default: return {};
  }
}
if (typeof module !== 'undefined') module.exports = { navigation };
