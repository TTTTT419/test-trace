// 在 Playwright 的独立空白页处理图片，原图不会进入被测网页。
export async function compareScreenshots(browser, before, after, rect = { x: 0, y: 0, width: 1, height: 1 }) {
  const { x, y, width, height } = rect;
  if (![x, y, width, height].every(Number.isFinite) || x < 0 || y < 0 || width <= 0 || height <= 0 ||
      x + width > 1.000001 || y + height > 1.000001) throw new Error('框选坐标无效');
  const page = await browser.newPage();
  try {
    const result = await page.evaluate(async ({ files, rect }) => {
      const [a, b] = await Promise.all(files.map(async data => {
        const bytes = Uint8Array.from(atob(data), ch => ch.charCodeAt(0));
        return createImageBitmap(new Blob([bytes]));
      }));
      if (a.width !== b.width || a.height !== b.height) throw new Error('截图尺寸不同，请用相同视口和缩放比例重新截图');
      const left = Math.floor(a.width * rect.x), top = Math.floor(a.height * rect.y);
      const w = Math.min(a.width, Math.ceil(a.width * (rect.x + rect.width))) - left;
      const h = Math.min(a.height, Math.ceil(a.height * (rect.y + rect.height))) - top;
      if (w < 1 || h < 1 || w * h > 16000000) throw new Error('请重新选择对比区域');
      const canvas = document.createElement('canvas');
      const gutter = 12, header = 34, slot = Math.max(w, 108);
      canvas.width = slot * 3 + gutter * 4;
      canvas.height = h + header + gutter;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.fillStyle = '#252528'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.font = '14px system-ui'; ctx.fillStyle = '#f5f5f7';
      const origin = i => gutter + (slot + gutter) * i;
      ['修改前', '修改后', '变化区域'].forEach((label, i) => ctx.fillText(label, origin(i), 23));
      const [old, next] = [a, b].map((img, i) => {
        ctx.drawImage(img, left, top, w, h, origin(i), header, w, h);
        return ctx.getImageData(origin(i), header, w, h).data;
      });
      const diff = ctx.createImageData(w, h);
      let changedPixels = 0;
      for (let i = 0; i < next.length; i += 4) {
        const changed = old[i] !== next[i] || old[i+1] !== next[i+1] || old[i+2] !== next[i+2];
        if (changed) changedPixels++;
        const gray = Math.round(35 + (next[i] + next[i+1] + next[i+2]) / 12);
        diff.data[i] = changed ? 255 : gray;
        diff.data[i+1] = changed ? 113 : gray;
        diff.data[i+2] = changed ? 100 : gray;
        diff.data[i+3] = 255;
      }
      ctx.putImageData(diff, origin(2), header);
      const data = canvas.toDataURL('image/png');
      if (!data.startsWith('data:image/png')) throw new Error('截图太大，请缩小对比区域');
      return { base64: data.split(',')[1], changedPixels, totalPixels: w * h };
    }, { files: [before, after].map(bytes => bytes.toString('base64')), rect });
    return { png: Buffer.from(result.base64, 'base64'), changedPixels: result.changedPixels, totalPixels: result.totalPixels };
  } finally {
    await page.close();
  }
}
