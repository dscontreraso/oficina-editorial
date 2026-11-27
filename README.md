# Oficina editorial · LinkedIn

Desarrollado por **Daniel Contreras** · [dscontreraso@unal.edu.co](mailto:dscontreraso@unal.edu.co)

Aplicativo local para planear, crear, aprobar, publicar y analizar tus publicaciones de LinkedIn. Cada publicación se crea de una de dos formas:

- **Escribirla tú:** texto, hashtags y, si quieres, imágenes (JPG, PNG), animaciones (GIF) o un video (MP4).
- **Pedírsela a Claude:** das el tema y tus indicaciones; Claude investiga en fuentes verificables, redacta con sus fuentes y diseña la imagen con tu identidad de marca.

Puedes planear varias publicaciones a la vez, cada una con su fecha y hora, y verlas en el calendario.

**Regla central:** ninguna publicación sale sin tu aprobación explícita, una por una. Si el contenido cambia después de aprobar (texto, hashtags, archivos o su texto alternativo), la aprobación se anula. Cambiar solo la hora no la anula.

## Inicio rápido (sin credenciales, sin costo)

Requiere Node.js 24 o superior.

```bash
npm install
```

```bash
npm start
```

Abre <http://localhost:8787>. El sistema arranca en **modo simulación**: lo que apruebes se escribe en `data/outbox/` a su hora, con el texto exacto que se enviaría, y nada llega a LinkedIn. Para cargar piezas de prueba, ejecuta `npm run demo`.

## Aplicación de escritorio (Windows)

La aplicación de escritorio es el mismo sistema empaquetado con Electron: abre el panel en su propia ventana y, al cerrarla, sigue funcionando en la **bandeja del sistema** (junto al reloj) para publicar a su hora lo que apruebes. Para cerrarla del todo: clic derecho en el icono → **Salir**.

- **Instalar:** ejecuta `Oficina-Editorial-Setup-<versión>.exe` (se genera en `dist/`). El instalador no está firmado digitalmente, así que Windows puede mostrar «Windows protegió su PC»: elige *Más información → Ejecutar de todas formas*.
- **Configuración y datos de la app instalada:** `%APPDATA%\Oficina Editorial\` (archivo `.env` y carpeta `data`). Desde el icono de la bandeja: *Editar configuración (.env)* y *Abrir carpeta de datos*. En la primera ejecución se crea un `.env` en modo simulación con su propio `APP_SECRET`.
- **Iniciar con Windows:** opción en el menú de la bandeja; arranca minimizada.
- Los enlaces externos (LinkedIn, fuentes, correo) se abren en tu navegador.
- Si ya hay un panel funcionando en el puerto 8787 (por ejemplo con `npm start`), la ventana lo usa en lugar de arrancar otro.

Para desarrolladores:

```bash
npm run app
```

```bash
npm run dist
```

`npm run app` abre la aplicación en modo desarrollo (usa el `.env` y `data/` del proyecto); `npm run dist` genera el instalador en `dist/`.

## El panel

| Pestaña | Para qué |
|---|---|
| **Publicaciones** | Calendario de dos semanas y lista de publicaciones: vista previa, control de calidad, aprobar, rechazar, pedir cambios a Claude, editar texto, hashtags, texto alternativo u hora, y registrar métricas de lo publicado. |
| **Nueva publicación** | Escribirla tú (con archivos) o pedírsela a Claude (una o varias, cada una a su hora). |
| **Analítica** | Impresiones, interacciones y tasas por publicación, tipo de contenido (texto, imagen, varias imágenes, GIF, video), franja horaria, día, pilar y origen; gráfica de evolución, hallazgos e informes. |
| **Sistema** | Conexión con LinkedIn y Claude, modo de publicación y parrilla automática. |

### Archivos que acepta LinkedIn

Según la documentación oficial (Images API y Videos API):

- Imágenes JPG o PNG y GIF animados: de 1 a 20 por publicación, cada una con menos de 36.152.320 píxeles; los GIF, hasta 250 cuadros.
- Video MP4: uno solo por publicación, de 3 segundos a 30 minutos y de 75 KB a 500 MB. Un video no se combina con imágenes.

**Gráfico animado (GIF) con datos oficiales.** El aplicativo puede generar un GIF con tu identidad de marca en el que la inflación anual mensual del DANE avanza mes a mes y se compara con el aumento del salario mínimo de cada año (serie del Banco de la República). Las cifras se descargan directamente de la fuente (`src/datos.js`) y se guardan en `data/datos/` con su URL y fecha de consulta; ni Claude ni nadie las transcribe a mano.

El panel reconoce el tipo de archivo por su contenido y rechaza lo que LinkedIn no acepta. La duración del video no se mide: el control de calidad te recuerda confirmarla. Escribe el texto alternativo de cada imagen; se publica con ella.

## Configuración

Todo se configura en el archivo `.env` (plantilla: `.env.example`). Empieza por `BRAND_NAME` y `BRAND_HANDLE`, que aparecen en la vista previa y en las imágenes de marca. Después de cambiar `.env`, reinicia `npm start`.

### Conectar LinkedIn

1. En <https://www.linkedin.com/developers/> crea una app (LinkedIn exige asociarla a una página de empresa; puede ser una página propia creada para este fin).
2. En *Products*, agrega **Share on LinkedIn** y **Sign In with LinkedIn using OpenID Connect**.
3. En *Auth*, registra la URL de redirección `http://localhost:8787/oauth/linkedin/callback`.
4. Copia *Client ID* y *Client Secret* a `LINKEDIN_CLIENT_ID` y `LINKEDIN_CLIENT_SECRET`.
5. Reinicia, abre el panel → **Sistema** → **Conectar / renovar**. El acceso dura unos 60 días; el panel avisa antes de que venza.

### Conectar Claude

Dos opciones:

- **Sesión en este equipo (sin clave, recomendada):** instala `ant`, la herramienta oficial de Anthropic (para Windows, el archivo `ant_<versión>_windows_amd64.zip` de <https://github.com/anthropics/anthropic-cli/releases>), y ejecuta `ant auth login`. El aplicativo usa esa sesión automáticamente. Si algún día Claude deja de responder por credenciales, vuelve a ejecutar `ant auth login`.
- **Clave de API:** crea una clave en <https://console.anthropic.com/> y escríbela en `ANTHROPIC_API_KEY` (tiene prioridad sobre la sesión).

Con cualquiera de las dos se habilitan «Pedírsela a Claude», «Pedir cambios a Claude», la lectura del analista en los informes y la parrilla automática. Cada pieza consume créditos de la API (investigación web y redacción). Sin clave, el modo manual funciona igual.

### Métricas

La forma recomendada para una cuenta personal es **importar el Excel de estadísticas de LinkedIn**: en LinkedIn ve a *Análisis* → estadísticas de publicaciones, elige *Últimos 90 días*, pulsa *Exportar* y luego, en el panel, **Analítica → Importar Excel de LinkedIn**. Cada publicación se empareja por el identificador de su URL; las que no salieron del aplicativo se ignoran. También se registra el total de seguidores. Ten en cuenta:

- Las publicaciones recientes traen todas las métricas (impresiones, alcance, reacciones, comentarios, compartidos, guardados, envíos, seguidores y visitas al perfil).
- Las más antiguas solo traen impresiones e interacciones totales, y solo se importan si el periodo exportado empieza antes de su publicación (si no, serían cifras parciales).

También puedes copiar las cifras a mano en cada publicación (**Registrar métricas**).

La API de métricas de LinkedIn (`r_member_postAnalytics`, producto Community Management API) solo se otorga, tras revisión, a organizaciones legalmente registradas; no está disponible para cuentas personales. Si algún día la obtienes, el aplicativo necesitará una segunda app de LinkedIn solo para métricas.

### Pasar a publicación real

Cambia `PUBLISH_MODE=real` en `.env` y reinicia. El encabezado del panel pasa a **Publicación real**.

## Uso

1. **Planear:** en **Nueva publicación**, escribe la pieza o pídesela a Claude. Con **Planear otra publicación** agregas varias, cada una con su fecha y hora; el panel propone franjas libres en días hábiles.
2. **Revisar:** en **Publicaciones**, cada pieza muestra la vista previa, las fuentes, las afirmaciones clasificadas (hecho, interpretación, hipótesis, proyección) y las advertencias de calidad.
3. **Aprobar:** una por una. Deja `npm start` corriendo: a la hora programada el sistema publica y registra el enlace.
4. **Medir:** registra o actualiza las métricas y revisa la pestaña **Analítica**.

El servidor debe estar encendido a la hora de publicar. Si el equipo estuvo apagado y la hora pasó hace más de `GRACE_MINUTES` (120 por defecto), la pieza vence en lugar de salir tarde; se reabre y se vuelve a aprobar.

## Comandos

| Comando | Qué hace |
|---|---|
| `npm start` | Panel y programador |
| `npm run demo` | Carga piezas de prueba |
| `npm run plan [AAAA-MM-DD]` | Claude genera la parrilla de LinkedIn de esa semana (requiere clave) |
| `npm run informe [dias]` | Informe de desempeño (7 por defecto) |
| `npm run muestras` | Regenera las láminas del manual de identidad en `brand/muestras/` |
| `npm test` | Pruebas de extremo a extremo |
| `node src/cli.js respaldo` | Copia de seguridad inmediata |

## Estructura

```
brand/            identidad visual (brand.json) y muestras
docs/             estrategia, arquitectura, implementación
src/
  workflow.js     estados y reglas de aprobación
  qa.js           control de calidad automático
  media.js        recepción y validación de imágenes, GIF y video
  scheduler.js    publicador: programación, reintentos, verificación
  analytics.js    métricas, análisis e informes
  server.js       servidor local del panel
  panel/          interfaz
  agents/         Claude: instrucciones, piezas a pedido, parrilla y ajustes
  render/         plantillas de imagen de marca
  publishers/     LinkedIn (Posts, Images y Videos API) y modo simulación
test/             pruebas
data/             base de datos, imágenes, archivos subidos, respaldos, informes (no se versiona)
```

## Seguridad

- `.env` y `data/` contienen credenciales y contenido: no los compartas ni los subas a ningún repositorio (ya están en `.gitignore`).
- El acceso a LinkedIn se guarda cifrado con `APP_SECRET`. Si cambias `APP_SECRET`, tendrás que reconectar.
- El panel solo responde en tu propio equipo (`127.0.0.1`).
