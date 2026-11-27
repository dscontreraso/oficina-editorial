// Aplicación de escritorio de la Oficina editorial (Electron).
// Desarrollado por Daniel Contreras · dscontreraso@unal.edu.co
//
// La aplicación arranca el mismo servidor local y el mismo programador que `npm start`, y muestra el panel en
// una ventana propia. Al cerrar la ventana sigue funcionando en la bandeja del sistema: así las publicaciones
// aprobadas salen a su hora. Para cerrarla del todo: icono de la bandeja → Salir.
import { app, BrowserWindow, Tray, Menu, shell, dialog, nativeImage, Notification } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const AUTOR = 'Daniel Contreras · dscontreraso@unal.edu.co';
app.setName('Oficina Editorial');
app.setAppUserModelId('com.dscontreraso.oficinaeditorial');

if (!app.requestSingleInstanceLock()) app.quit();

// ---------- Dónde viven la configuración y los datos ----------
// Instalada: en la carpeta de datos del usuario (%APPDATA%\Oficina Editorial). En desarrollo: en el proyecto.
const BASE = app.isPackaged ? app.getPath('userData') : ROOT;
const ENV_FILE = path.join(BASE, '.env');
const DATA_DIR = path.join(BASE, 'data');
if (app.isPackaged) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(ENV_FILE)) {
    // Primera ejecución: configuración de partida con un secreto propio para cifrar los accesos.
    const plantilla = fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8')
      .replace(/^APP_SECRET=.*$/m, `APP_SECRET=${crypto.randomBytes(24).toString('hex')}`);
    fs.writeFileSync(ENV_FILE, plantilla);
  }
}
process.env.OE_ENV_FILE = ENV_FILE;
process.env.OE_DATA_DIR = DATA_DIR;

const icono = nativeImage.createFromPath(path.join(ROOT, 'build', 'icon.png'));
let ventana = null; let bandeja = null; let url = null; let saliendo = false; let avisoBandeja = false; let modoExterno = false;

function crearVentana() {
  if (ventana) { ventana.show(); ventana.focus(); return; }
  ventana = new BrowserWindow({
    width: 1320, height: 900, minWidth: 820, minHeight: 600, title: 'Oficina Editorial', icon: icono, backgroundColor: '#F4F1EA',
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  ventana.removeMenu();
  ventana.loadURL(url);
  // Lo que no es el panel local (LinkedIn, fuentes, correo) se abre en el navegador del sistema.
  const esLocal = (u) => u.startsWith(url);
  ventana.webContents.setWindowOpenHandler(({ url: u }) => { if (!esLocal(u)) shell.openExternal(u); return { action: 'deny' }; });
  const externo = (e, u) => { if (!esLocal(u)) { e.preventDefault(); shell.openExternal(u); } };
  ventana.webContents.on('will-navigate', externo);
  ventana.webContents.on('will-redirect', externo); // p. ej. el inicio de sesión de LinkedIn
  ventana.on('close', (e) => {
    if (saliendo || modoExterno) return;
    e.preventDefault(); ventana.hide();
    if (!avisoBandeja && Notification.isSupported()) {
      avisoBandeja = true;
      new Notification({ title: 'Oficina Editorial sigue activa', body: 'Está en la bandeja del sistema para publicar a su hora lo que apruebes. Para cerrarla: icono → Salir.', icon: icono }).show();
    }
  });
  ventana.on('closed', () => { ventana = null; });
}

function acercaDe() {
  dialog.showMessageBox({
    type: 'info', title: 'Acerca de Oficina Editorial', icon: icono,
    message: `Oficina Editorial ${app.getVersion()}`,
    detail: `Planea, crea (a mano o con Claude), aprueba, publica y analiza tus publicaciones de LinkedIn.\n\nDesarrollado por ${AUTOR}\n\nConfiguración: ${ENV_FILE}\nDatos: ${DATA_DIR}`,
  });
}

function crearBandeja() {
  bandeja = new Tray(nativeImage.createFromPath(path.join(ROOT, 'build', 'tray.png')));
  bandeja.setToolTip('Oficina Editorial · LinkedIn');
  const menu = () => Menu.buildFromTemplate([
    { label: 'Abrir el panel', click: crearVentana },
    { type: 'separator' },
    { label: 'Iniciar con Windows', type: 'checkbox', checked: app.getLoginItemSettings().openAtLogin, click: (i) => { app.setLoginItemSettings({ openAtLogin: i.checked, args: ['--oculta'] }); bandeja.setContextMenu(menu()); } },
    { label: 'Editar configuración (.env)', click: () => shell.openPath(ENV_FILE) },
    { label: 'Abrir carpeta de datos', click: () => shell.openPath(DATA_DIR) },
    { type: 'separator' },
    { label: 'Acerca de', click: acercaDe },
    { label: 'Salir (deja de publicar)', click: () => { saliendo = true; app.quit(); } },
  ]);
  bandeja.setContextMenu(menu());
  bandeja.on('click', crearVentana);
}

app.on('second-instance', crearVentana);
app.on('window-all-closed', () => { if (modoExterno) app.quit(); }); // con el servidor propio sigue en la bandeja

app.whenReady().then(async () => {
  const { config } = await import('../src/config.js');
  url = `http://localhost:${config.port}`;
  // Si ya hay un panel funcionando en ese puerto (p. ej. `npm start`), la ventana lo usa y no arranca otro.
  const yaActivo = await fetch(`http://127.0.0.1:${config.port}/api/estado`, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok).catch(() => false);
  if (yaActivo) {
    modoExterno = true;
    dialog.showMessageBox({ type: 'info', title: 'Oficina Editorial', message: 'El panel ya está funcionando en otro proceso.', detail: `Hay un servidor activo en ${url} (por ejemplo, abierto con «npm start»). Esta ventana lo usará; las publicaciones las hace ese proceso, así que no lo cierres.` });
  } else {
    try {
      const { iniciar } = await import('../src/arranque.js');
      await iniciar();
    } catch (err) {
      dialog.showErrorBox('No se pudo iniciar Oficina Editorial', `${err.message}\n\nRevisa la configuración en:\n${ENV_FILE}`);
      app.quit(); return;
    }
    crearBandeja();
  }
  if (!process.argv.includes('--oculta')) crearVentana();
});
