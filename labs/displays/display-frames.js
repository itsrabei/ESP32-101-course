// Each timeline entry owns its layers and display settings.
(() => {
  const current = () => playlist[selected];
  const layer = () => current().layers[current().active];
  const textLayer = () => ({kind:'text', text:'', size:mono ? 12 : 24, ink:'#ffffff', x:width/2, y:height/2});
  const frame = (name, layers = [], delay = 2000) => ({
    name, layers, active:layers.length - 1, delay, duration:'', bg:'#000000', threshold:128, invert:false
  });
  const imageLayer = (image, name) => ({kind:'image', image, name, scale:100, x:width/2, y:height/2});
  function closeLayers(layers) {
    for (const item of layers) item.image?.close();
  }
  function describe(item) {
    return item.kind === 'text' ? item.text.trim().slice(0,40) || 'Text' : item.name;
  }
  let importStride = 1;
  function showSampling() {
    const group = current().gif;
    const slider = el('gifStride');
    el('gifSampling').hidden = mono && !group;
    slider.disabled = busy || (mono && !group);
    if (!group) {
      if (!mono) {
        slider.removeAttribute('max');
        slider.value = importStride;
        el('sampleCount').textContent = 'Keep every Nth frame of the next GIF. Use 1 for all frames.';
      }
      return;
    }
    const count = playlist.filter(f => f.gif === group).length;
    group.stride = Math.min(count, group.stride);
    slider.max = count;
    slider.value = group.stride;
    el('sampleCount').textContent = group.name + ' · 1 in ' + group.stride + ' · ' +
      Math.ceil(count/group.stride) + ' of ' + count + (mono ? ' frames to upload' : ' frames for preview, streaming and loop upload');
  }
  el('gifStride').oninput = () => {
    if (busy) return;
    const value = Number(el('gifStride').value);
    if (!Number.isSafeInteger(value) || value < 1) return;
    if (current().gif) current().gif.stride = value;
    else importStride = value;
    showSampling();
  };
  if (!mono) el('gifStride').onblur = showSampling;
  function select(index) {
    selected = index;
    showSampling();
    const f = current(), item = layer();
    el('items').replaceChildren(...playlist.map((entry,i) => new Option((i+1)+' · '+entry.name)));
    el('items').selectedIndex = index;
    el('layers').replaceChildren(...f.layers.map((entry,i) => new Option((i+1)+' · '+describe(entry))));
    el('layers').selectedIndex = f.active;
    for (const id of ['duration','bg',...(mono ? ['threshold'] : [])]) el(id).value = f[id];
    if (mono) el('invert').checked = f.invert;
    const text = item?.kind === 'text';
    el('caption').value = text ? item.text : '';
    el('size').value = text ? item.size : 12;
    el('ink').value = text ? item.ink : '#ffffff';
    for (const id of ['caption','size','ink','emoji']) el(id).disabled = !text;
    el('picker').hidden = true;
    el('emoji').setAttribute('aria-expanded','false');
    el('scaleBox').hidden = item?.kind !== 'image';
    el('scale').value = item?.scale || 100;
    el('drop').disabled = !item;
    controls();
    render();
  }
  canvas.drawLayers = ctx => {
    const f = current();
    ctx.fillStyle = f.bg;
    ctx.fillRect(0,0,width,height);
    for (const item of f.layers) {
      if (item.kind === 'image') {
        const ratio = Math.min(width/item.image.width,height/item.image.height)*item.scale/100;
        const w = item.image.width*ratio, h = item.image.height*ratio;
        ctx.drawImage(item.image,item.x-w/2,item.y-h/2,w,h);
      } else {
        ctx.font = item.size+'px "Segoe UI", "Segoe UI Emoji", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = item.ink;
        const lines = item.text.split('\n');
        lines.forEach((line,i) => ctx.fillText(line,item.x,item.y+(i-(lines.length-1)/2)*item.size*1.15));
      }
    }
  };
  el('items').onchange = () => select(el('items').selectedIndex);
  el('layers').onchange = () => {
    current().active = el('layers').selectedIndex;
    select(selected);
  };
  el('blank').onclick = () => {
    playlist.splice(selected+1,0,frame('Blank'));
    select(selected+1);
  };
  el('remove').onclick = () => {
    closeLayers(playlist.splice(selected,1)[0].layers);
    if (!playlist.length) playlist.push(frame('Blank'));
    select(Math.min(selected,playlist.length-1));
  };
  el('addText').onclick = () => {
    current().active = current().layers.push(textLayer())-1;
    select(selected);
    el('caption').focus();
  };
  el('drop').onclick = () => {
    const f = current();
    closeLayers(f.layers.splice(f.active,1));
    f.active = Math.min(f.active,f.layers.length-1);
    select(selected);
  };
  for (const id of ['bg','duration',...(mono ? ['threshold','invert'] : [])]) el(id).oninput = () => {
    current()[id] = id === 'invert' ? el(id).checked : el(id).value;
    if (id === 'duration') el('fast').checked = false;
    render();
  };
  for (const [id,key] of [['caption','text'],['size','size'],['ink','ink'],['scale','scale']]) {
    el(id).oninput = () => {
      if (!el(id).validity.valid || ((id === 'size' || id === 'scale') && !el(id).value)) return;
      layer()[key] = el(id).value;
      el('layers').selectedOptions[0].text = (current().active+1)+' · '+describe(layer());
      render();
    };
  }
  picker.addEventListener('click',() => el('caption').oninput());
  function position(event) {
    if (busy || !layer()) return;
    const rect = canvas.getBoundingClientRect();
    layer().x = Math.round(Math.max(0,Math.min(width,(event.clientX-rect.left)*width/rect.width)));
    layer().y = Math.round(Math.max(0,Math.min(height,(event.clientY-rect.top)*height/rect.height)));
    render();
  }
  canvas.onpointerdown = e => { canvas.setPointerCapture(e.pointerId); position(e); };
  canvas.onpointermove = e => { if (canvas.hasPointerCapture(e.pointerId)) position(e); };
  async function importFiles(input, overlays) {
    busy = true; controls();
    const frames = [], layers = [];
    try {
      for (const file of input.files) {
        if (!overlays && (/\.gif$/i.test(file.name) || file.type === 'image/gif')) {
          if (!window.ImageDecoder) throw Error('Use desktop Chrome or Edge for GIF animation.');
          const gif = new ImageDecoder({data:await file.arrayBuffer(),type:'image/gif',preferAnimation:true});
          try {
            await gif.tracks.ready;
            await gif.completed;
            const group = {name:file.name, stride:mono ? 1 : importStride};
            for (let i=0; i<gif.tracks.selectedTrack.frameCount; i++) {
              const {image} = await gif.decode({frameIndex:i});
              try {
                const delay = (image.duration ?? 100000)/1000;
                const item = imageLayer(await createImageBitmap(image),file.name);
                const entry = frame(file.name+' · '+(i+1),[item],delay);
                entry.gif = group;
                frames.push(entry);
              } finally { image.close(); }
            }
          } finally { gif.close(); }
        } else {
          const item = imageLayer(await createImageBitmap(file),file.name);
          if (overlays) layers.push(item);
          else frames.push(frame(file.name,[item]));
        }
      }
      if (overlays && layers.length) {
        current().layers.push(...layers);
        current().active = current().layers.length-1;
      } else if (frames.length) {
        const empty = playlist.length === 1 && current().layers.every(l => l.kind === 'text' && !l.text)
          && !current().duration && current().bg === '#000000' && !current().invert && Number(current().threshold) === 128;
        const start = empty ? 0 : selected+1;
        playlist.splice(start,empty ? 1 : 0,...frames);
        selected = start;
      }
    } catch (error) {
      closeLayers(layers);
      for (const f of frames) closeLayers(f.layers);
      statusText('Import failed. '+error.message);
    } finally { input.value = ''; busy = false; select(selected); }
  }
  el('file').onchange = e => importFiles(e.target,false);
  el('overlay').onchange = e => importFiles(e.target,true);
  function frameDelay(f) {
    return el('fast').checked ? 0 : f.duration === '' ? f.delay : Number(f.duration)*1000;
  }

  function packFrame(rgba, duration) {
    const ms = Math.round(duration);
    if (!Number.isFinite(ms) || ms < 0 || ms > 0xffffffff) throw Error('Frame duration exceeds the board timer range.');
    let packet = 'F'+ms.toString(16).padStart(8,'0');
    for (let page = 0; page < height/8; page++) {
      for (let x = 0; x < width; x++) {
        let bits = 0;
        for (let bit = 0; bit < 8; bit++) {
          if (rgba[4*((page*8+bit)*width+x)]) bits |= 1 << bit;
        }
        packet += bits.toString(16).padStart(2,'0');
      }
    }
    return packet;
  }

  async function uploadColorFrame(pixels,duration,index) {
    const ms = Math.round(duration);
    if (!Number.isFinite(ms) || ms < 0 || ms > 0xffffffff) throw Error('Frame duration exceeds the board timer range.');
    await command('FRAME '+ms,'FRAME '+index);
    for (let y = 0; y < height; y++) {
      const raw = encodePixels(pixels.subarray(y*width*4,(y+1)*width*4));
      let runs = '';
      for (let x = 0; x < width;) {
        const color = raw.slice(x*4,x*4+4);
        let end = x+1;
        while (end < width && raw.startsWith(color,end*4)) end++;
        runs += (end-x).toString(16).padStart(2,'0')+color;
        x = end;
      }
      await command(runs.length < raw.length ? 'R'+runs : 'U'+raw,'ROW '+y);
      el('progress').value = y+1;
    }
  }

  function playbackSamples() {
    const samples = [];
    const groups = new Map();
    for (const [index, entry] of playlist.entries()) {
      const delay = frameDelay(entry);
      if (entry.gif) {
        const progress = groups.get(entry.gif) || {seen:0};
        groups.set(entry.gif, progress);
        if (progress.seen++ % entry.gif.stride !== 0) {
          progress.sample.duration += delay;
          continue;
        }
        progress.sample = {index, duration:delay};
        samples.push(progress.sample);
      } else {
        samples.push({index, duration:delay});
      }
    }
    return samples;
  }

  async function boardLoop(upload) {
    if (busy || !port) return;
    const original = selected;
    busy = true;
    controls();
    try {
      if (upload) {
        const samples = playbackSamples();
        await command('LOOP '+samples.length,'LOOP READY');
        for (let i = 0; i < samples.length; i++) {
          select(samples[i].index);
          statusText('Uploading frame '+(i+1)+' of '+samples.length);
          const pixels = ctx.getImageData(0,0,width,height).data;
          const duration = samples[i].duration;
          if (mono) await command(packFrame(pixels,duration),'FRAME '+i);
          else await uploadColorFrame(pixels,duration,i);
        }
        await command('PLAY','PLAYING');
        statusText('Loop playing from board RAM. Keep the board powered.');
      } else {
        await command('STOP','STOPPED');
        statusText('Board loop stopped.');
      }
    } catch (error) { statusText(error.message); }
    finally { busy = false; select(original); }
  }
  el('uploadLoop').onclick = () => boardLoop(true);
  el('stopLoop').onclick = () => boardLoop(false);
  async function run(send) {
    if (busy) return;
    busy = true; playing = playlist.length > 1; paused = stopped = false; jump = null;
    controls();
    try {
      if (send) await command('HELLO',mono ? 'OLED128x64' : 'TFT240x280');
      const samples = mono ? playlist.map((f,index) => ({index,duration:frameDelay(f)})) : playbackSamples();
      let cursor = samples.findLastIndex(sample => sample.index <= selected);
      const previous = [];
      do {
        select(samples[cursor].index);
        const f = current();
        statusText((send ? 'Sending ' : 'Previewing ')+(selected+1)+' · '+f.name);
        const start = performance.now();
        if (send) await sendFrame(previous);
        else await new Promise(resolve => requestAnimationFrame(resolve));
        if (!playing) break;
        const delay = samples[cursor].duration;
        let remaining = delay - (performance.now()-start);
        while (!stopped && jump === null && (paused || remaining > 0)) {
          const before = performance.now(), counting = !paused;
          await new Promise(resolve => setTimeout(resolve,paused ? 32 : Math.min(32,remaining)));
          if (counting && !paused) remaining -= performance.now()-before;
        }
        if (!stopped) {
          const backwards = jump !== null && jump !== (selected+1)%playlist.length;
          cursor = (cursor + (backwards ? -1 : 1) + samples.length)%samples.length;
        }
        jump = null;
      } while (!stopped);
      statusText(playing ? 'Playback stopped' : 'Frame displayed on '+displayName());
    } catch (error) {
      if (send) await closePort();
      statusText(error.message);
    } finally { busy = playing = stopped = false; controls(); showSampling(); }
  }
  el('play').onclick = () => run(false);
  el('send').onclick = () => run(true);
  playlist.push(frame('Blank',[textLayer()]));
  select(0);
})();


