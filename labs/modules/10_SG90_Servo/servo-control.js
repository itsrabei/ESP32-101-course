function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function angleToPulse(angle, minUs = 500, maxUs = 2400) {
  const clamped = clamp(Number(angle), 0, 180);
  return Math.round(minUs + (clamped / 180) * (maxUs - minUs));
}

function pulseToAngle(us, minUs = 500, maxUs = 2400) {
  if (maxUs <= minUs) return 0;
  const clamped = clamp(Number(us), minUs, maxUs);
  return Math.round(((clamped - minUs) / (maxUs - minUs)) * 180);
}

/**
 * Maps pointer offset (dx, dy) from rotary dial center to 0..180 deg
 * across a 270-degree arc (-135 deg bottom-left -> +135 deg bottom-right).
 */
function knobPointerToAngle(dx, dy) {
  // Angle from 12-o'clock (0 deg), positive clockwise [-180, +180]
  const degFromTop = (Math.atan2(dx, -dy) * 180) / Math.PI;
  if (degFromTop <= -135) return 0;
  if (degFromTop >= 135) return 180;
  return ((degFromTop + 135) / 270) * 180;
}

function parseServoLine(line) {
  const trimmed = String(line || '').trim();
  if (trimmed.startsWith('ERR ')) {
    return { type: 'error', message: trimmed.slice(4).trim() };
  }
  if (!trimmed.startsWith('SERVO ')) return null;
  const fields = {};
  for (const token of trimmed.slice(6).split(/\s+/)) {
    const eq = token.indexOf('=');
    if (eq > 0) fields[token.slice(0, eq)] = token.slice(eq + 1);
  }
  const angle = Number(fields.angle);
  const target = Number(fields.target);
  const us = Number(fields.us);
  const speed = Number(fields.speed);
  const minUs = Number(fields.minUs);
  const maxUs = Number(fields.maxUs);
  if (![angle, target, us, speed, minUs, maxUs].every(Number.isFinite) || !fields.mode) {
    return null;
  }
  return {
    type: 'servo',
    angle,
    target,
    us,
    mode: fields.mode,
    speed,
    minUs,
    maxUs,
    active: fields.active === '1'
  };
}

function formatSequenceCommand(steps, loop = false) {
  let list;
  if (typeof steps === 'string') {
    const raw = steps.trim();
    if (!raw) throw Error('Enter at least one step as angle:ms.');
    list = raw.split(',').map(part => {
      const pair = part.trim().split(':');
      if (pair.length !== 2 || !pair[0].trim() || !pair[1].trim()) {
        throw Error('Each step must use angle:ms (for example 90:500).');
      }
      return { angle: Number(pair[0]), ms: Number(pair[1]) };
    });
  } else if (Array.isArray(steps)) {
    list = steps.map(s => ({ angle: Number(s?.angle), ms: Number(s?.ms) }));
  } else {
    throw Error('Enter at least one step as angle:ms.');
  }

  if (!list.length) throw Error('Enter at least one step as angle:ms.');
  if (list.length > 16) throw Error('Sequences support up to 16 steps.');

  const encoded = list.map(({ angle, ms }) => {
    if (!Number.isFinite(angle) || angle < 0 || angle > 180) {
      throw Error('Step angle must be between 0 and 180 degrees.');
    }
    if (!Number.isFinite(ms) || ms < 50 || ms > 10000) {
      throw Error('Step hold time must be between 50 and 10000 ms.');
    }
    return `${Math.round(angle)}:${Math.round(ms)}`;
  });

  return `SEQ ${encoded.join(',')}${loop ? ' LOOP' : ''}`;
}

if (typeof module !== 'undefined') {
  module.exports = {
    clamp,
    angleToPulse,
    pulseToAngle,
    knobPointerToAngle,
    parseServoLine,
    formatSequenceCommand
  };
}
