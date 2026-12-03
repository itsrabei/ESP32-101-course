function startTerminal(onData, onReset) {
  const byId = id => document.getElementById(id);
  const connect = byId('connect'), panel = byId('controls'), log = byId('log'), status = byId('status');
  let reader, writer, closing = false;
  function append(text) {
    log.textContent = (log.textContent + text).slice(-24000);
    if (byId('follow').checked) log.scrollTop = log.scrollHeight;
  }
  async function send(data) {
    try {
      if (!writer || closing) throw Error('Connect the ESP32 first.');
      await writer.write(new TextEncoder().encode(data));
    } catch (err) { status.textContent = err.message; }
  }
  byId('clear').onclick = () => { log.textContent = ''; };
  connect.onclick = async () => {
    if (reader) {
      closing = true;
      connect.disabled = panel.disabled = true;
      await reader.cancel().catch(() => {});
      return;
    }
    connect.disabled = true;
    let port, opened = false;
    try {
      port = await navigator.serial.requestPort();
      await port.open({baudRate:115200});
      opened = true;
      reader = port.readable.getReader();
      writer = port.writable.getWriter();
      const decoder = new TextDecoder();
      log.textContent = '';
      onReset();
      panel.disabled = connect.disabled = false;
      connect.textContent = 'Disconnect';
      status.textContent = 'Connected · 115200 baud';
      while (!closing) {
        const {value, done} = await reader.read();
        if (done) break;
        const chunk = decoder.decode(value, {stream:true});
        append(chunk);
        onData(chunk);
      }
      status.textContent = 'Disconnected';
    } catch (err) { status.textContent = err.message; }
    finally {
      panel.disabled = true;
      reader?.releaseLock();
      writer?.releaseLock();
      reader = writer = null;
      if (opened) await port.close().catch(() => {});
      closing = false;
      connect.disabled = false;
      connect.textContent = 'Connect USB';
    }
  };
  if (!navigator.serial) {
    connect.disabled = true;
    status.textContent = 'Open this local file in desktop Chrome or Edge to use USB serial.';
  }
  return send;
}
