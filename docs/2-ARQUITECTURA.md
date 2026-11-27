# Fase 3 · Arquitectura tecnológica

> **Actualización del 27 de noviembre de 2026.** El aplicativo ahora publica solo en LinkedIn (Posts, Images y Videos API: texto, imágenes, GIF y video), crea piezas a mano o a pedido de Claude, permite planear varias publicaciones a distintas horas y analiza las métricas por tipo de contenido, día y franja. Las menciones a Instagram y X en este documento quedan como referencia histórica del diseño inicial; el funcionamiento vigente está descrito en el README.

Fecha de verificación de API, permisos y precios: **9 de noviembre de 2026**. Estos datos cambian; cada afirmación lleva su fuente para poder revisarla.

## 1. Qué permite hoy cada red (verificado)

| | LinkedIn (perfil personal) | Instagram | X |
|---|---|---|---|
| Vía oficial | Producto de autoservicio **Share on LinkedIn** + *Sign In with LinkedIn using OpenID Connect* | **Instagram API with Instagram Login** | **API v2**, OAuth 2.0 con PKCE |
| Permisos | `w_member_social`, `openid`, `profile` | `instagram_business_basic`, `instagram_business_content_publish` | `tweet.read`, `tweet.write`, `users.read`, `media.write`, `offline.access` |
| Requisito de cuenta | Cualquier perfil; hay que crear una app de desarrollador | **Cuenta profesional** (creador o empresa). No exige página de Facebook | App en la consola de desarrolladores con créditos comprados |
| Costo | Sin costo | Sin costo | **Pago por uso**: USD 0,015 por publicación; **USD 0,20 si lleva URL**; USD 0,005 por lectura |
| Límites | 150 solicitudes diarias por miembro | 100 publicaciones por API cada 24 h; **solo JPEG**; la imagen debe estar en una **URL pública** | Tope de 3 millones de lecturas al mes |
| Vigencia del acceso | ~60 días; reconexión manual desde el panel | Token de 60 días, renovable automáticamente | Token corto con renovación automática |
| Métricas por API | Solo con `r_member_postAnalytics` (Community Management API, **sujeto a aprobación**) | Sí (insights de cada publicación) | Sí (cada lectura se paga) |

Fuentes: [Share on LinkedIn](https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/share-on-linkedin) · [Member Post Statistics](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/members/post-statistics) · [Instagram: publicación de contenido](https://developers.facebook.com/docs/instagram-platform/content-publishing/) · [Instagram API with Instagram Login](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/) · [Precios de la API de X](https://docs.x.com/x-api/getting-started/pricing) · [Carga de medios en X](https://docs.x.com/x-api/media/quickstart/media-upload-chunked)

**Consecuencias de diseño:**

- **X sin enlaces en el texto.** Una publicación con URL cuesta trece veces más. Las piezas de X citan la fuente por nombre ("según el DANE…"); el enlace queda en la ficha de la pieza. El control de calidad bloquea los enlaces salvo que se active `X_ALLOW_LINKS`.
- **Instagram necesita alojamiento público de imágenes.** El sistema sube los JPEG a un bucket compatible con S3 (se recomienda Cloudflare R2) con ruta aleatoria.
- **LinkedIn exige reconexión cada ~60 días.** El panel avisa con 7 días de anticipación.
- **Las métricas de LinkedIn probablemente serán manuales** al comienzo. El panel tiene un formulario por pieza.

## 2. Comparación de alternativas

| Criterio | **A. Aplicación propia local (elegida)** | B. n8n autoalojado + Airtable/Notion | C. Make + Buffer + Canva |
|---|---|---|---|
| Costo inicial | Ninguno | Servidor y configuración | Ninguno |
| Costo mensual | USD 0 de plataforma (solo uso de API) | Servidor ~USD 5–20; Airtable/Notion según plan | Suscripciones de Make, Buffer y Canva |
| Facilidad de implementación | Ya implementada; `npm install` y `npm start` | Media: flujos visuales, pero requiere Docker o servidor | Alta al inicio, frágil al crecer |
| Garantía "nada sin aprobación" | **En código, con pruebas automatizadas** | Depende de que nadie altere un flujo | Depende de la configuración de cada herramienta |
| Escalabilidad | Suficiente para una marca personal; migrable a un servidor | Alta | Limitada por operaciones y planes |
| Seguridad | Credenciales locales cifradas; panel accesible solo desde el propio equipo | Credenciales en el servidor | Credenciales en tres proveedores |
| Mantenimiento | Un proceso, una base de datos de un archivo | Actualizaciones de n8n y del servidor | Bajo, pero sujeto a cambios de terceros |
| Dependencia de proveedores | Mínima (solo las API oficiales) | Media | Alta |
| Diseño gráfico | Plantillas propias en código, 100 % reproducibles | Requiere servicio externo de imágenes | Canva: mejor para edición manual; su automatización exige plan de pago |

**Decisión: A.** Tres razones técnicas:

1. **El requisito más importante es una invariante, no un flujo.** "Nunca publicar sin aprobación explícita, individual y vigente" se garantiza mejor en una máquina de estados con pruebas que en un diagrama editable.
2. **Costo y entorno.** El equipo tiene Node.js y no tiene Docker; n8n autoalojado añadiría un servidor y mantenimiento sin aportar nada que el caso necesite.
3. **Trazabilidad.** Una sola base de datos registra cada aprobación, cambio, intento y decisión de los agentes.

**Cuándo reconsiderar:** si se quiere operar sin dejar el computador encendido, la misma aplicación se despliega sin cambios en un servidor pequeño (~USD 5–7 al mes). Si una API directa quedara bloqueada (por ejemplo, LinkedIn retira el acceso), **Buffer** es el plan B: su plan gratuito incluye 3 canales y acceso por API según su [página de precios](https://buffer.com/pricing); el conector no está implementado.

**PostgreSQL:** no se usa. SQLite (incluido en Node.js) cubre de sobra el volumen (decenas de piezas al mes) con respaldo diario automático. El modelo de datos es SQL estándar y se migra sin rediseño.

## 3. Diagrama

```mermaid
flowchart TB
  subgraph Agentes["Agentes de IA (Claude API)"]
    A1[1 Inteligencia de actualidad<br/>búsqueda web] --> A3
    A2[2 Investigador académico<br/>búsqueda web] --> A3
    A8[8 Analista de desempeño] -. recomendaciones .-> A3
    A3[3 Estratega editorial<br/>parrilla semanal] --> A4[4 Redactor<br/>una llamada por red]
    A4 --> A5[5 Diseñador<br/>define láminas]
    A5 --> R[Motor de plantillas<br/>SVG → JPEG]
    R --> A6[6 Control de calidad<br/>reglas + revisión editorial]
  end
  A6 -->|pendiente_aprobacion| P[Panel de aprobación<br/>localhost:8787]
  A6 -->|qa_fallida| P
  P -->|Aprobar: una pieza, una red| S[7 Publicador<br/>programador determinista]
  P -->|Solicitar ajustes| A4
  P -->|Rechazar| X0[(Archivo)]
  S --> LI[LinkedIn API]
  S --> IG[Instagram API]
  S --> XX[X API]
  S -->|imágenes| H[Bucket público S3/R2] --> IG
  LI & IG & XX -->|identificador y enlace| V[Verificación]
  V --> M[Métricas 24 h · 72 h · 7 d] --> A8
  DB[(SQLite: piezas, eventos, métricas,<br/>ejecuciones de agentes, alertas)] --- Agentes
  DB --- P
  DB --- S
```

## 4. Estados de una pieza

```mermaid
stateDiagram-v2
  [*] --> borrador
  borrador --> pendiente_aprobacion: control de calidad sin errores
  borrador --> qa_fallida: errores bloqueantes
  qa_fallida --> pendiente_aprobacion: corrección
  pendiente_aprobacion --> aprobada: APROBACIÓN HUMANA
  pendiente_aprobacion --> ajustes_solicitados
  pendiente_aprobacion --> rechazada
  ajustes_solicitados --> pendiente_aprobacion: redactor aplica ajuste
  aprobada --> pendiente_aprobacion: se retira o cambia el contenido
  aprobada --> publicando: llegó la hora
  aprobada --> vencida: hora pasada > 120 min
  publicando --> publicada
  publicando --> aprobada: fallo recuperable (reintento con espera)
  publicando --> fallida: fallo definitivo o resultado incierto
  publicada --> verificada
  fallida --> borrador: reabrir (exige aprobar de nuevo)
  vencida --> borrador: reabrir
```

Los once estados del requerimiento se corresponden así: investigación, propuesta, generación y diseño ocurren antes de `borrador` (quedan registrados en `agent_runs`); revisión automática → `qa_fallida`/`pendiente_aprobacion`; aprobación o ajustes → `aprobada`/`ajustes_solicitados`/`rechazada`; programación → `aprobada` con `scheduled_at`; publicación → `publicando`/`publicada`; verificación → `verificada`; medición → tabla `metrics`.

## 5. Garantías de seguridad del flujo

| Riesgo | Mecanismo | Prueba automatizada |
|---|---|---|
| Publicar sin aprobación | El publicador solo consulta piezas en estado `aprobada` | Sí |
| Aprobar una red y que salgan las otras | Cada pieza pertenece a una sola red y se aprueba por separado | Sí |
| Aprobar algo distinto de lo que se vio | La aprobación guarda el hash del texto, hilo, hashtags e imágenes; debe coincidir con el que mostraba el panel | Sí |
| Contenido alterado después de aprobar | Cualquier cambio anula la aprobación; el publicador recalcula el hash antes de enviar | Sí |
| Publicaciones duplicadas | Toma atómica de la pieza; avance parcial guardado (hilos, imágenes); texto idéntico en la misma red bloqueado | Sí |
| Republicar tras un corte de red | Un resultado incierto **no** se reintenta: se alerta para verificación manual | Sí |
| Publicar tarde porque el equipo estuvo apagado | Pasada la ventana de gracia, la pieza vence | Sí |
| Proceso interrumpido a mitad de envío | Al arrancar, las piezas en `publicando` pasan a `fallida` con alerta | Sí |
| Robo de credenciales | Tokens cifrados (AES-256-GCM) con `APP_SECRET`; `.env` fuera de control de versiones; panel solo en 127.0.0.1 con protección CSRF | Sí (cifrado) |
| Información no verificada | Fuente obligatoria para cifras y hechos; gráficos sin fuente o unidad bloqueados | Parcial |
| Pérdida de datos | Respaldo diario en `data/respaldos` (14 copias) | No |

## 6. Modelo de datos

| Tabla | Contenido |
|---|---|
| `posts` | Una fila por pieza y red: semana, pilar, formato, objetivo, público, título, texto, hilo, hashtags, llamado, fuentes, afirmaciones clasificadas, justificación, láminas, imágenes, fecha programada, estado, informe de calidad, hash de contenido, hash aprobado, fecha de aprobación, intentos, avance parcial, identificador externo, enlace, fechas de publicación y verificación, último error |
| `events` | Bitácora inmutable: quién hizo qué y cuándo (creación, cambios, aprobaciones, rechazos, intentos, publicaciones) |
| `metrics` | Mediciones por pieza y corte (24 h, 72 h, 7 d, manual) |
| `agent_runs` | Cada ejecución de un agente: entrada, salida, modelo y consumo de tokens |
| `alerts` | Errores y avisos para el panel (y el webhook opcional) |
| `kv` | Configuración dinámica: horarios, recomendaciones del analista, expedientes de investigación, tokens cifrados |

## 7. Agentes

| # | Agente | Implementación | Salida |
|---|---|---|---|
| 1 | Inteligencia económica y actualidad | Claude + búsqueda y lectura web | Expediente de 8–14 hallazgos con fuente original |
| 2 | Investigador académico | Claude + búsqueda y lectura web | 5–8 referencias verificadas |
| 3 | Estratega editorial | Claude, salida estructurada | Parrilla: red, fecha, pilar, formato, objetivo, público, justificación |
| 4 | Redactor | Claude, una llamada por red | Texto, hilo, hashtags, fuentes, afirmaciones clasificadas |
| 5 | Diseñador | Claude define láminas; el motor de plantillas las dibuja | Imágenes JPEG con identidad de marca |
| 6 | Control de calidad | Reglas en código + revisión editorial de Claude | Errores (bloquean) y advertencias |
| 7 | Publicador | **Código determinista, sin IA** | Publicación, verificación, reintentos, alertas |
| 8 | Analista de desempeño | Agregación en código + lectura de Claude | Informe y recomendaciones para el estratega |

El publicador no usa un modelo a propósito: la decisión de publicar no debe depender de un sistema probabilístico. Ningún agente tiene acceso a las funciones de aprobar o publicar.

## 8. Costos mensuales estimados

| Concepto | Estimación | Base |
|---|---|---|
| X | USD 0,5–1,5 | 30–90 publicaciones a USD 0,015, más lecturas de métricas a USD 0,005 |
| LinkedIn, Instagram | USD 0 | API sin costo |
| Claude API | USD 8–25 (**sin medir**) | 4 parrillas al mes; modelo `claude-opus-5-5` a USD 4 / 20 por millón de tokens de entrada / salida, más búsquedas web |
| Alojamiento de imágenes | USD 0 esperado | Volumen de pocos MB al mes; confirmar la capa gratuita vigente del proveedor |
| Infraestructura | USD 0 en el equipo propio; ~USD 5–7 en un servidor | Opcional |
| **Total** | **≈ USD 10–30 al mes** | |

El costo de Claude es una estimación previa: no se ha ejecutado ninguna parrilla real. La tabla `agent_runs` registra el consumo exacto desde la primera ejecución. Si conviene reducirlo, `CLAUDE_MODEL` y `CLAUDE_EFFORT` se cambian en `.env`.
