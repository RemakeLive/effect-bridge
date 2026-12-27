export {};
const canvas = document.querySelector("canvas")!,
  ctx = canvas.getContext("2d")!;
const id = location.hash.slice(1);
function connect() {
  const ws = new WebSocket("ws://" + location.host + "/watch/" + id);
  let busy = false,
    serial = 0;
  const clear = () => {
    serial++;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  };
  ws.onclose = () => {
    clear();
    setTimeout(connect, 1500);
  };
  ws.onmessage = async ({ data }) => {
    if (data === "clear") return clear();
    if (busy) return;
    busy = true;
    const token = serial;
    try {
      const frame = await createImageBitmap(data);
      if (token === serial) {
        if (canvas.width !== frame.width || canvas.height !== frame.height) {
          canvas.width = frame.width;
          canvas.height = frame.height;
        }
        ctx.globalCompositeOperation = "copy";
        ctx.drawImage(frame, 0, 0);
      }
      frame.close();
    } finally {
      busy = false;
    }
  };
}
if (/^[a-f0-9]{32}$/.test(id)) connect();
