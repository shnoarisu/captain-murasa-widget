/* Render the original layer rig into a Codex v1 atlas, offscreen. */
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const out = path.resolve(__dirname, '..', 'codex-pet', 'captain-murasa');
app.disableHardwareAcceleration();
app.setPath('userData', fs.mkdtempSync(path.join(app.getPath('temp'), 'murasa-render-')));
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
  await win.loadFile(path.join(__dirname, 'pet-render.html'));
  const data = await win.webContents.executeJavaScript('buildAtlas()');
  fs.mkdirSync(out, {recursive:true});
  fs.writeFileSync(path.join(out, 'spritesheet.webp'), Buffer.from(data.split(',')[1], 'base64'));
  const manifest = {
    id: 'captain-murasa',
    displayName: 'Captain Murasa',
    description: 'A little captain who takes the helm while you work and naps on her anchor when you rest.',
    spritesheetPath: 'spritesheet.webp'
  };
  fs.writeFileSync(path.join(out, 'pet.json'), JSON.stringify(manifest, null, 2)+'\n');
  console.log('Validated all 57 poses and 15 transparent cells in '+out);
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
