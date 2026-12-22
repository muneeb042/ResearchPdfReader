// Prints small copies of the test pictures into the log, for builds that can only be followed there.
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { readdir, readFile } from 'node:fs/promises';
for (const name of (await readdir('test-output')).filter((n) => /\.(png|jpe?g|heic)$/i.test(n))) {
  try {
    const image = await loadImage(await readFile(`test-output/${name}`));
    const scale = Math.min(1, 1300 / image.width);
    const canvas = createCanvas(image.width * scale, image.height * scale);
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    const data = canvas.toBuffer('image/jpeg', 70).toString('base64');
    console.log(`PICTURE ${name}`);
    for (let i = 0; i < data.length; i += 4000) console.log(`PIC:${data.slice(i, i + 4000)}`);
    console.log('PICTURE END');
  } catch (e) { console.log(name, String(e)); }
}
