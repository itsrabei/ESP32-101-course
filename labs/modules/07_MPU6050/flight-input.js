function createFlightMotion() {
  let roll = 0, pitch = 0, previous = -Infinity, boost = 0;
  const clamp = n => Math.max(-1, Math.min(1, n));
  return function read(line, now) {
    const packet = /^Accel XYZ\(g\) (\S+) (\S+) (\S+) \| Gyro XYZ\(deg\/s\) (\S+) (\S+) (\S+) \| Chip /.exec(line);
    if (!packet) return null;
    const values = packet.slice(1).map(Number);
    if (!values.every(Number.isFinite)) return null;
    const [ax, ay, az, gx, gy, gz] = values;
    const dt = (now - previous) / 1000;
    previous = now;
    const measuredRoll = Math.atan2(ay, az);
    const measuredPitch = Math.atan2(ax, Math.hypot(ay, az));
    if (dt > 0.7 || dt < 0) {
      roll = measuredRoll;
      pitch = measuredPitch;
      boost = 0;
    } else {
      const radians = Math.PI / 180;
      roll += gx * radians * dt;
      pitch -= gy * radians * dt;
      // Correct gyro drift with gravity while the board is moving gently.
      if (Math.abs(Math.hypot(ax, ay, az) - 1) < 0.16) {
        const mix = 1 - Math.exp(-dt * 5);
        const delta = measuredRoll - roll;
        roll += mix * Math.atan2(Math.sin(delta), Math.cos(delta));
        pitch += mix * (measuredPitch - pitch);
      }
      const upward = az - Math.cos(roll) * Math.cos(pitch);
      boost = Math.max(0, boost - dt, clamp((upward - 0.22) * 2));
    }
    return { x: clamp(2*Math.sin(pitch)), y: clamp(2*Math.sin(roll)), rudder: clamp(gz/100), boost };
  };
}
if (typeof module !== 'undefined') module.exports = createFlightMotion;
