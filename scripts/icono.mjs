// Genera el ícono de la aplicación (build/icon.png, 512 px) con los colores de la marca.
import sharp from 'sharp';
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="96" fill="#0E1A2B"/>
  <rect x="96" y="96" width="120" height="120" fill="#E4572E"/>
  <text x="96" y="420" font-family="Georgia, serif" font-weight="700" font-size="210" fill="#F4F1EA">OE</text>
</svg>`;
await sharp(Buffer.from(svg)).png().toFile('build/icon.png');
await sharp(Buffer.from(svg)).resize(32, 32).png().toFile('build/tray.png');
console.log('build/icon.png y build/tray.png');
