function encodePixels(rgba, mono = false) {
  let result = '';
  for (let i = 0; i < rgba.length; i += 4) {
    if (mono) { result += rgba[i] ? "1" : "0"; continue; }
    const pixel = ((rgba[i] >> 3) << 11) | ((rgba[i+1] >> 2) << 5) | (rgba[i+2] >> 3);
    result += pixel.toString(16).padStart(4, '0');
  }
  return result;
}
const el = id => document.getElementById(id);
const ctx = el('preview').getContext('2d', {alpha:false});
const statusText = message => el('status').textContent = message;
let port, reader, writer, listening, pending;
let bitmap, busy = false;
const playlist = [];
let selected = 0, decoder, frameCount = 1, stopped = false, playing = false;
let x = .5, y = .5;
const canvas = el('preview');
const {width,height} = canvas;
const mono = canvas.dataset.display === 'oled';
const displayName = () => mono ? 'OLED' : 'TFT';
const settings = new WeakMap();
const fields = ['caption','size','ink','bg','duration', ...(mono ? ['threshold'] : [])];
function readDesign() {
  return {values:fields.map(id => el(id).value), x, y, inverted:mono && el('invert').checked};
}
const defaults = readDesign();
function restoreDesign(design) {
  fields.forEach((id,i) => { el(id).value = design.values[i]; });
  x = design.x; y = design.y;
  if (mono) el('invert').checked = design.inverted;
}
let paused = false, jump = null;
function controls() {
  el('connect').disabled = busy || !navigator.serial;
  el('connect').textContent = port ? 'Disconnect' : 'Connect';
  el('editor').disabled = busy;
  for (const id of ['uploadLoop','stopLoop']) {
    if (el(id)) el(id).disabled = busy || !port;
  }
  el('send').disabled = busy || !port;
  el('send').textContent = 'Send to ' + displayName();
  el('remove').hidden = !playlist.length;
  el('items').hidden = !playlist.length;
  el('play').hidden = playlist.length < 2 && frameCount < 2;
  el('transport').hidden = !playing;
  el('pause').textContent = paused ? 'Resume' : 'Pause';
  el('stop').hidden = !playing;
  if (playing) el('send').disabled = true;
}
function drawSingleImage() {
  ctx.fillStyle = el('bg').value;
  ctx.fillRect(0,0,width,height);
  if (bitmap) {
    const sourceWidth = bitmap.displayWidth || bitmap.width;
    const sourceHeight = bitmap.displayHeight || bitmap.height;
    const scale = Math.min(width/sourceWidth,height/sourceHeight);
    const w = Math.max(1,Math.round(sourceWidth*scale)), h = Math.max(1,Math.round(sourceHeight*scale));
    ctx.drawImage(bitmap,Math.floor((width-w)/2),Math.floor((height-h)/2),w,h);
  }
  const lines = el('caption').value.split('\n');
  const size = Math.max(1,Math.min(128,Number(el('size').value) || 1));
  ctx.fillStyle = el('ink').value;
  ctx.font = size + 'px "Segoe UI", "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  lines.forEach((line,i) => ctx.fillText(line,x*width,y*height+(i-(lines.length-1)/2)*size*1.15));
}
function render() {
  if (canvas.drawLayers) canvas.drawLayers(ctx);
  else drawSingleImage();
  if (mono) {
    const image = ctx.getImageData(0,0,width,height);
    const data = image.data;
    const cutoff = Number(el('threshold').value);
    const inverted = Boolean(el('invert').checked);
    for (let i=0; i<data.length; i+=4) {
      const light = .2126*data[i] + .7152*data[i+1] + .0722*data[i+2];
      data[i] = data[i+1] = data[i+2] = (light >= cutoff) !== inverted ? 255 : 0;
    }
    ctx.putImageData(image,0,0);
  }
  if (!canvas.drawLayers && playlist[selected]) settings.set(playlist[selected],readDesign());
  el('progress').value = 0;
}
for (const id of [...fields, ...(mono ? ['invert'] : [])]) el(id).oninput = render;
const picker = el('picker');
el('emoji').onclick = () => {
  picker.hidden = !picker.hidden;
  el('emoji').setAttribute('aria-expanded', String(!picker.hidden));
};
picker.onclick = event => {
  const button = event.target.closest('button');
  if (!button) return;
  const caption = el('caption');
  caption.setRangeText(button.textContent,caption.selectionStart,caption.selectionEnd,'end');
  picker.hidden = true;
  el('emoji').setAttribute('aria-expanded','false');
  caption.focus();
  render();
};
function place(event) {
  if (busy) return;
  const rect = canvas.getBoundingClientRect();
  x = Math.max(0,Math.min(1,(event.clientX-rect.left)/rect.width));
  y = Math.max(0,Math.min(1,(event.clientY-rect.top)/rect.height));
  render();
}
canvas.onpointerdown = e => { canvas.setPointerCapture(e.pointerId); place(e); };
canvas.onpointermove = e => { if (canvas.hasPointerCapture(e.pointerId)) place(e); };
function refreshList() {
  el('items').replaceChildren(...playlist.map((file,index) => new Option(file.name,String(index))));
  el('items').selectedIndex = selected;
}
async function selectItem(index) {
  decoder?.close(); decoder = null;
  bitmap?.close(); bitmap = null;
  selected = index;
  el('items').selectedIndex = index;
  frameCount = 1;
  const file = playlist[index];
  restoreDesign(file ? settings.get(file) : defaults);
  if (file && (file.type === 'image/gif' || /\.gif$/i.test(file.name))) {
    if (typeof ImageDecoder === 'undefined') throw Error('Open this page in desktop Chrome or Edge for animated GIF decoding.');
    decoder = new ImageDecoder({data:await file.arrayBuffer(),type:'image/gif',preferAnimation:true});
    await decoder.tracks.ready;
    await decoder.completed;
    frameCount = decoder.tracks.selectedTrack.frameCount;
    bitmap = (await decoder.decode({frameIndex:0})).image;
  } else if (file) bitmap = await createImageBitmap(file);
  render();
}
async function changeSelection(index) {
  busy = true; controls();
  try { await selectItem(index); statusText(port ? 'Ready to send' : 'Connect to send your design.'); }
  catch (error) { render(); statusText('Could not open file. ' + error.message); }
  finally { busy = false; controls(); }
}
el('items').onchange = () => changeSelection(el('items').selectedIndex);
el('remove').onclick = async () => {
  playlist.splice(selected,1);
  refreshList();
  await changeSelection(Math.max(0,Math.min(selected,playlist.length-1)));
};
el('file').onchange = async () => {
  const added = Array.from(el('file').files);
  if (!added.length) return;
  const first = playlist.length;
  for (const [i,file] of added.entries()) {
    settings.set(file,first === 0 && i === 0 ? readDesign() : defaults);
    playlist.push(file);
  }
  el('file').value = '';
  refreshList();
  await changeSelection(first);
};
async function listen() {
  let buffer = '';
  const decoder = new TextDecoder();
  while (true) {
    const {value,done} = await reader.read();
    if (done) break;
    buffer += decoder.decode(value,{stream:true});
    const lines = buffer.split('\n');
    buffer = lines.pop().slice(-256);
    for (const line of lines) {
      if (!pending) continue;
      const reply = line.trim();
      if (reply === pending.expected) pending.resolve();
      else if (reply === 'OLED128x64' || reply === 'TFT240x280' || (!mono && reply === 'ERROR OLED_NOT_FOUND')) {
        const detected = reply === 'TFT240x280' ? 'TFT' : 'OLED';
        pending.reject(Error('Board is running the ' + detected + ' sketch. Upload the ' + displayName() + ' sketch for this editor.'));
      } else if (reply === 'ERROR OLED_NOT_FOUND') pending.reject(Error('OLED not found. Check power and I2C wiring, then reset the ESP32 and reconnect.'));
      else if (reply === 'ERROR LOOP_MEMORY') pending.reject(Error('Insufficient board RAM. Use fewer frames, or stop the current board loop to free memory.'));
      else if (reply === 'ERROR') pending.reject(Error('Board rejected the command. For loop upload, flash the updated '+displayName()+' sketch.'));
    }
  }
}
async function command(line, expected) {
  let timer;
  const reply = new Promise((resolve,reject) => {
    pending = {expected, resolve, reject};
    timer = setTimeout(() => reject(Error('No reply. Check the sketch and reconnect.')), 4000);
  });
  try { await Promise.all([reply, writer.write(new TextEncoder().encode(line+'\n'))]); }
  finally { clearTimeout(timer); pending = null; }
}
async function closePort() {
  if (reader) {
    await reader.cancel().catch(()=>{});
    await listening;
    reader.releaseLock(); reader = null;
  }
  writer?.releaseLock(); writer = null;
  if (port) await port.close().catch(()=>{});
  port = null;
}
el('connect').onclick = async () => {
  busy = true; controls();
  try {
    if (port) { await closePort(); statusText('Disconnected'); }
    else {
      port = await navigator.serial.requestPort();
      await port.open({baudRate:115200});
      reader = port.readable.getReader(); writer = port.writable.getWriter();
      listening = listen().catch(() => { pending?.reject(Error('Serial connection lost.')); statusText('Serial connection lost. Reconnect your ESP32.'); });
      statusText('Checking ' + displayName() + ' sketch...');
      await new Promise(resolve => setTimeout(resolve,1500));
      await command('\nHELLO',mono ? 'OLED128x64' : 'TFT240x280');
      statusText('Connected');
    }
  } catch (error) { await closePort(); statusText(error.message); }
  finally { busy = false; controls(); }
};
async function sendFrame(previous) {
  const pixels = ctx.getImageData(0,0,width,height).data;
  for (let y=0; y<height; y++) {
    if (stopped) break;
    const row = encodePixels(pixels.subarray(y*width*4,(y+1)*width*4),mono);
    if (mono || previous[y] !== row) {
      await command(String(y).padStart(3,'0') + row,'OK '+y);
      previous[y] = row;
    }
    el('progress').value = y+1;
  }
}
el('pause').onclick = () => {
  paused = !paused;
  controls();
  statusText(paused ? 'Paused' : 'Playing');
};
function skip(direction) {
  jump = ((jump ?? selected) + direction + playlist.length) % playlist.length;
}
el('prev').onclick = () => skip(-1);
el('next').onclick = () => skip(1);
el('stop').onclick = () => { stopped = true; };
async function play(send) {
  if (busy) return;
  busy = true; stopped = false; paused = false; jump = null;
  playing = playlist.length > 1 || frameCount > 1;
  controls();
  const previous = [];
  try {
    if (send && mono) await command('HELLO','OLED128x64');
    if (!playing) {
      await sendFrame(previous);
      statusText('Image displayed on ' + displayName());
      return;
    }
    do {
      await selectItem(selected);
      const seconds = Number(el('duration').value);
      // A blank GIF duration plays one native cycle. A timed GIF repeats or trims to fit.
      const timed = Number.isFinite(seconds) && seconds > 0;
      const duration = timed ? seconds * 1000 : frameCount === 1 ? 2000 : Infinity;
      let elapsed = 0, frame = 0;
      while (!stopped && jump === null && elapsed < duration) {
        if (frame || elapsed) {
          if (decoder) {
            const next = await decoder.decode({frameIndex:frame});
            bitmap.close(); bitmap = next.image; render();
          }
        }
        statusText((paused ? 'Paused on ' : send ? 'Sending ' : 'Previewing ') + playlist[selected].name);
        if (send) await sendFrame(previous);
        const nativeDelay = frameCount > 1 ? Math.max(20,(bitmap.duration || 100000)/1000) : duration;
        const hold = Math.min(nativeDelay,duration-elapsed);
        let held = 0;
        while (!stopped && jump === null && (paused || held < hold)) {
          const start = performance.now();
          const counting = !paused;
          await new Promise(resolve => setTimeout(resolve,paused ? 40 : Math.min(40,hold-held)));
          if (counting && !paused) held += performance.now()-start;
        }
        elapsed += hold;
        frame = (frame+1) % frameCount;
        if (!timed && frame === 0) break;
      }
      if (!stopped) selected = jump ?? (selected+1) % playlist.length;
      jump = null;
    } while (!stopped);
    statusText('Playback stopped');
  } catch (error) {
    if (send) await closePort();
    statusText(error.message);
  } finally { busy = false; stopped = false; playing = false; controls(); }
}
el('play').onclick = () => play(false);
el('send').onclick = () => play(true);
if (!navigator.serial) statusText('Open this file in desktop Chrome or Edge to use USB serial.');
controls();



