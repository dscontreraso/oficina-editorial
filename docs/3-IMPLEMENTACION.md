# Fases 4, 5 y 6 · Estado del desarrollo, analítica y plan de puesta en producción

> **Actualización del 27 de noviembre de 2026.** El aplicativo ahora publica solo en LinkedIn (Posts, Images y Videos API: texto, imágenes, GIF y video), crea piezas a mano o a pedido de Claude, permite planear varias publicaciones a distintas horas y analiza las métricas por tipo de contenido, día y franja. Las menciones a Instagram y X en este documento quedan como referencia histórica del diseño inicial; el funcionamiento vigente está descrito en el README.

## 1. Qué está construido y qué está probado

| Componente | Estado | Evidencia |
|---|---|---|
| Máquina de estados y reglas de aprobación | Construido y probado | 17 pruebas automatizadas (`npm test`) |
| Motor de plantillas e identidad visual | Construido y probado | Láminas en `brand/muestras/`; revisión visual |
| Control de calidad determinista | Construido y probado | Pruebas + pieza de demostración bloqueada |
| Panel de aprobación | Construido y probado en navegador | Aprobación, rechazo de hash incorrecto, bloqueo por calidad, protección CSRF |
| Programador, reintentos, vencimiento, recuperación | Construido y probado | Pruebas + publicación simulada real en el servidor |
| Analítica: recolección, tablero, informes | Construido; agregación probada | Pruebas con métricas simuladas |
| Agentes de IA (flujo semanal completo) | **Construido, sin ejecutar** | No había credenciales de Claude en el equipo |
| Publicador de LinkedIn | **Construido, sin ejecutar contra la red** | Escrito contra la documentación oficial |
| Publicador de X | **Construido, sin ejecutar contra la red** | Ídem |
| Publicador de Instagram y alojamiento S3 | **Construido, sin ejecutar contra la red** | Ídem |

### Puntos por confirmar en la primera ejecución real

Son los lugares donde la documentación consultada no cubre exactamente lo implementado. Conviene probarlos uno por uno con una publicación de prueba (y borrarla después):

1. **LinkedIn, varias imágenes.** La guía de *Share on LinkedIn* muestra una imagen por publicación. El código envía varias en la misma lista; si LinkedIn lo rechaza, hay que migrar los carruseles a la API `rest/posts` o publicar solo la portada.
2. **X, carga de imágenes.** La guía oficial ejemplifica video (`tweet_video`); el código usa el mismo flujo con `tweet_image`.
3. **Instagram, nombres de métricas.** La lista `reach,likes,comments,shares,saved,views` es configurable (`INSTAGRAM_INSIGHT_METRICS`) por si Meta devuelve error con alguna.
4. **Instagram, límite de carrusel.** La documentación indica hasta 20 elementos en un apartado; el sistema usa 10 como tope conservador.
5. **Claude, combinación de parámetros.** Respaldo ante rechazos (`CLAUDE_FALLBACKS`), salida estructurada y búsqueda web no se han ejercitado juntos. Si la API devuelve un error 400, desactivar primero `CLAUDE_FALLBACKS=false`.

### Fuera del alcance de esta versión

- **Reels y videos:** el sistema entrega guion (texto) y portada 1080×1920; grabar y subir el video es manual.
- **Historias de Instagram** y **artículos largos de LinkedIn**.
- **Respuestas y participación en conversaciones de X:** no se automatizan. Responder a terceros de forma automática choca con el requisito de aprobación individual y con las reglas de automatización de la plataforma. Los agentes pueden proponer hilos y comentarios propios; las respuestas son tuyas.
- **Conector de Buffer** (plan B) y **fotografías en las plantillas**.

## 2. Analítica (fase 5)

- **Recolección:** tres cortes por pieza (24 h, 72 h, 7 días). Automática en Instagram y X; en LinkedIn, automática solo si se aprueba `r_member_postAnalytics`, y manual desde el panel en caso contrario. Los seguidores se registran a mano en la pestaña Analítica (ninguna de las tres API los entrega de forma simple con los permisos básicos).
- **Tablero** (pestaña Analítica): publicaciones, impresiones, interacciones, comentarios, compartidos, guardados, clics y tasa de interacción, por red, pilar, formato y franja horaria; piezas de mayor alcance.
- **Informes:** semanal automático cada lunes y bajo demanda (`npm run informe 7` o `30`). Se guardan en `data/informes/`.
- **Optimización:** el analista escribe recomendaciones y, si la evidencia alcanza, nuevas franjas horarias. El estratega las recibe en la siguiente parrilla. El mecanismo ajusta *propuestas*; cada pieza sigue pasando por tu aprobación.

## 3. Cronograma de puesta en producción

| Semana | Actividad | Responsable | Depende de |
|---|---|---|---|
| 1 | Revisar estrategia e identidad; ajustar nombre, usuario, paleta o tono | Titular | — |
| 1 | Obtener clave de la API de Claude; ejecutar la primera parrilla en simulación | Titular + sistema | Clave de API |
| 1 | Revisar la calidad de la primera parrilla; afinar instrucciones de los agentes | Titular | Primera parrilla |
| 2 | Crear app de LinkedIn y conectar; publicación de prueba | Titular | Cuenta de desarrollador |
| 2 | Crear app de X, comprar créditos mínimos, conectar; publicación de prueba | Titular | Medio de pago |
| 2 | Convertir Instagram a cuenta profesional; crear app de Meta; crear bucket; publicación de prueba | Titular | Cuenta de Meta para desarrolladores |
| 3 | Operación real con frecuencia reducida (LinkedIn 2, Instagram 2, X 4) | Titular + sistema | Redes conectadas |
| 4 | Frecuencia objetivo; primer informe semanal con datos reales | Sistema | Dos semanas de datos |
| 6–8 | Primer ajuste de horarios y pilares con base en resultados | Analista + titular | ≥ 8 piezas por franja |

## 4. Presupuesto

| Rubro | Único | Mensual |
|---|---|---|
| Desarrollo | Hecho | — |
| Claude API | — | USD 8–25 (estimado) |
| X | Recarga inicial de créditos | USD 0,5–1,5 |
| LinkedIn, Instagram, alojamiento de imágenes | — | USD 0 esperado |
| Servidor (opcional, si no se usa el equipo propio) | — | USD 5–7 |
| **Total** | | **≈ USD 10–30** |

## 5. Riesgos

| Riesgo | Probabilidad | Impacto | Mitigación |
|---|---|---|---|
| Un agente presenta como hecho algo no verificado | Media | Alto (reputación) | Tres capas: instrucciones, control de calidad, aprobación humana con fuentes y afirmaciones a la vista. **Abre los enlaces de las cifras antes de aprobar.** |
| Cambio de precios o reglas de una API | Media | Medio | Publicadores aislados por red; Buffer como plan B; verificación trimestral de la tabla de la arquitectura |
| El equipo está apagado a la hora de publicar | Alta | Bajo | La pieza vence y avisa en vez de salir tarde; opción de servidor |
| Vence el acceso a LinkedIn (60 días) | Segura | Bajo | Aviso con 7 días; reconexión en dos clics |
| Publicación duplicada | Baja | Medio | Garantías descritas en la arquitectura |
| Fatiga de aprobación (aprobar sin leer) | Media | Alto | Frecuencia inicial moderada; el control de calidad filtra antes |
| Conflicto de interés o uso de información institucional | Baja | Alto | Regla editorial explícita y revisión del agente de calidad; la decisión final es tuya |
| Tono artificial, "suena a IA" | Media | Medio | Usar "Solicitar modificaciones" con comentarios concretos; incorporar los patrones repetidos a `prompts.js` |

## 6. Plan de pruebas

1. **Automatizadas:** `npm test` (17 casos sobre aprobación, programación, reintentos, duplicados, vencimiento, métricas y cifrado). Ejecutarlas después de cualquier cambio en el código.
2. **Simulación de extremo a extremo:** `npm run demo`, aprobar una pieza en el panel con hora cercana y comprobar el archivo generado en `data/outbox/`.
3. **Primera parrilla real en simulación:** `PUBLISH_MODE=simulacion` con clave de Claude. Revisar fuentes, cifras y tono de cada pieza.
4. **Prueba por red:** con `PUBLISH_MODE=real`, aprobar una sola pieza neutra por red, confirmar que aparece, que el panel registra el enlace y borrarla en la red.
5. **Prueba de fallo:** desconectar internet con una pieza aprobada a punto de salir y comprobar el reintento y la alerta.

**Criterio de paso a producción:** las cinco pruebas superadas y los cinco "puntos por confirmar" resueltos.

## 7. Operación y mantenimiento

| Frecuencia | Tarea |
|---|---|
| Domingo o lunes | Revisar y aprobar la parrilla (se genera sola el domingo desde las 18:00 si el sistema está encendido, o con el botón del panel) |
| Diaria | Dejar el sistema encendido en las franjas de publicación; mirar las alertas del panel |
| Semanal | Leer el informe; registrar seguidores y, si aplica, métricas de LinkedIn |
| Cada ~60 días | Reconectar LinkedIn desde la pestaña Sistema |
| Trimestral | Verificar precios y reglas de las API (tabla de la arquitectura); actualizar dependencias con `npm update` y ejecutar `npm test` |
| Automática | Respaldo diario de la base de datos; renovación del token de Instagram; informe semanal |

**Dónde tocar qué:** tono y reglas de los agentes → `src/agents/prompts.js` · identidad visual → `brand/brand.json` y `src/render/templates.js` · reglas de calidad → `src/qa.js` · frecuencia, modo y credenciales → `.env`.
