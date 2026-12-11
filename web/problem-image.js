export async function problemImage(url, rects, note, metadata) {
  const image = new Image(); image.src = url; await image.decode();
  const width = Math.max(320, image.naturalWidth), padding = 20;
  if (width > 16384) throw new Error('图片太宽，请使用交接文档保留原图');
  const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d');
  const font = Math.max(16, Math.min(32, Math.round(width / 34))), lineHeight = Math.ceil(font * 1.6);
  ctx.font = `${font}px system-ui, sans-serif`;
  const lines = [];
  for (const paragraph of String(note).split('\n')) {
    let line = '';
    for (const character of paragraph) {
      if (line && ctx.measureText(line + character).width > width - padding * 2) { lines.push(line); line = ''; }
      line += character;
    }
    lines.push(line);
  }
  const height = image.naturalHeight + padding * 3 + lineHeight * (lines.length + 1);
  if (height > 16384 || width * height > 32_000_000) throw new Error('图片和备注过长，请使用交接文档完整导出');
  canvas.width = width; canvas.height = height;
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, width, height); ctx.drawImage(image, 0, 0);
  ctx.strokeStyle = '#e12c45'; ctx.lineWidth = Math.max(3, image.naturalWidth / 350);
  for (const r of rects) ctx.strokeRect(r.x * image.naturalWidth, r.y * image.naturalHeight, r.width * image.naturalWidth, r.height * image.naturalHeight);
  ctx.font = `${font}px system-ui, sans-serif`; ctx.textBaseline = 'top'; ctx.fillStyle = '#203933';
  lines.forEach((line, index) => ctx.fillText(line, padding, image.naturalHeight + padding + index * lineHeight));
  ctx.fillStyle = '#52665d'; ctx.fillText(metadata, padding, height - padding - lineHeight, width - padding * 2);
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('问题图生成失败')), 'image/png'));
}
