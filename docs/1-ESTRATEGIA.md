# Fases 1 y 2 · Estrategia de marca y estrategia editorial

> **Actualización del 27 de noviembre de 2026.** El aplicativo ahora publica solo en LinkedIn (Posts, Images y Videos API: texto, imágenes, GIF y video), crea piezas a mano o a pedido de Claude, permite planear varias publicaciones a distintas horas y analiza las métricas por tipo de contenido, día y franja. Las menciones a Instagram y X en este documento quedan como referencia histórica del diseño inicial; el funcionamiento vigente está descrito en el README.

Este documento es la base de conocimiento que comparten los agentes (su versión operativa está en `src/agents/prompts.js`). Lo que aquí se cambie debe reflejarse allí.

## 1. Posicionamiento

**Una voz analítica en economía, datos y estrategia que explica problemas públicos y organizacionales complejos con rigor y sin solemnidad.**

- **Territorio:** la intersección entre coyuntura económica, evidencia cuantitativa y decisiones de planeación. Pocos perfiles en español cubren los tres a la vez: los economistas de coyuntura rara vez hablan de gestión, y los divulgadores de datos rara vez hablan de política pública.
- **Promesa al lector:** *sales de cada pieza entendiendo algo que antes no entendías, y sabiendo de dónde salió el dato.*
- **Lo que la marca no es:** un agregador de noticias, una cuenta institucional, un vendedor de cursos, ni una colección de frases motivacionales.

### Propuesta de valor por audiencia

| Audiencia | Qué necesita | Qué le da la marca | Red principal |
|---|---|---|---|
| Directivos y profesionales del sector público y privado | Leer la coyuntura rápido y con criterio | Hecho → por qué importa → qué implica, en dos minutos | LinkedIn |
| Economistas, analistas y científicos de datos | Rigor, método, fuentes | Datos trazables, lectura crítica de estudios | LinkedIn, X |
| Estudiantes y profesionales jóvenes | Entender conceptos difíciles | Carruseles y microexplicaciones visuales | Instagram |
| Periodistas, académicos y conversación pública | Una voz citable y oportuna | Comentario breve, argumentado, el mismo día del dato | X |

### Personalidad

| Rasgo | Se nota en | Se evita |
|---|---|---|
| **Académico** | Conceptos definidos, cifra con fuente y fecha, límites del dato explícitos | Jerga gratuita, citas de autoridad sin enlace |
| **Profesional** | Síntesis, orientación a la decisión, lenguaje ejecutivo | Tono de comunicado de prensa |
| **Fresco** | Preguntas incómodas, ejemplos cotidianos, ritmo | Anzuelos vacíos, emojis en serie, frases de plantilla |

Prueba rápida de tono: si el párrafo podría estar en un boletín institucional, está acartonado; si podría estar en un anuncio, está comercial; si solo lo entiende un colega, está muy de aula.

## 2. Arquitectura temática

Cinco pilares, con un techo de 40 % por pilar en cada semana (el estratega lo aplica y el tablero lo mide):

| Clave | Pilar | Ángulo propio |
|---|---|---|
| `economia` | Economía nacional e internacional | Qué significa el indicador, no solo cuánto dio |
| `planeacion` | Planeación estratégica y gestión basada en riesgos | Decisiones bajo incertidumbre, con casos |
| `innovacion` | Innovación y transformación digital | IA y automatización vistas desde la productividad y las instituciones |
| `datos` | Estadística, ciencia de datos y analítica | Cómo leer (y cómo no leer) una cifra o un gráfico |
| `critico` | Pensamiento crítico y conocimiento aplicado | Qué dice realmente un estudio y qué lección deja para Colombia |

Distribución orientativa con 13 piezas semanales: 3 · 2 · 3 · 3 · 2, rotando cuál pilar lidera en cada red.

## 3. Reglas editoriales

1. **No se inventa nada:** ni cifras, ni citas, ni estudios, ni acontecimientos. Sin fuente original verificada, el dato no se usa.
2. **Toda cifra lleva** entidad emisora, fecha del dato y enlace.
3. **Se distingue** hecho, interpretación, hipótesis y proyección. Cada pieza declara sus afirmaciones clasificadas; el panel las muestra.
4. **Ninguna noticia sin análisis.** Estructura obligatoria: acontecimiento → fecha y fuente → dato central → por qué importa → implicaciones → reflexión propia.
5. **Independencia:** nada reservado ni institucional; nada que pueda leerse como posición de un empleador.
6. **Atribución:** ideas ajenas con autor; citas textuales entre comillas.
7. **Gráficos:** solo con datos de las fuentes de la pieza, con unidad, fuente, fecha de consulta y nota metodológica. Nunca se interpola.

Estas reglas se hacen cumplir en tres capas: las instrucciones de los agentes, el control de calidad automático (`src/qa.js`, que bloquea la aprobación) y la revisión humana.

### Criterios de selección de acontecimientos

Un hecho entra a la parrilla si cumple al menos tres de cinco: (1) fuente primaria disponible; (2) toca un pilar; (3) hay un ángulo que la prensa no dio; (4) tiene implicación concreta para Colombia; (5) sigue vigente el día de publicación. Se descarta lo que solo admite repetir el titular.

## 4. Estrategia por plataforma

| | LinkedIn | Instagram | X |
|---|---|---|---|
| Objetivo | Autoridad y reputación profesional | Reconocimiento y divulgación | Conversación y oportunidad |
| Formatos | Análisis, carrusel, caso, pregunta de debate | Carrusel, infografía, dato, microexplicación, portada de reel | Comentario, dato, hilo |
| Estilo | Argumentativo, con síntesis | Visual, una idea por lámina | Directo, provocador con sustento |
| Texto | 900–1.600 caracteres (máx. 3.000) | Pie de 300–900 | 280 por mensaje |
| Hashtags | hasta 5 | hasta 8 | hasta 2 |
| Pieza gráfica | 1080×1350, hasta 10 láminas | 1080×1350, hasta 10 láminas | 1600×900, una lámina |
| Enlaces | Al final, en "Fuentes" | Fuentes por nombre | Sin enlaces (ver costo en Arquitectura) |

**No se replica.** Un mismo tema puede aparecer en dos redes solo si cambian el ángulo y el formato.

## 5. Frecuencia y horarios

Frecuencia inicial (configurable en `.env`): **LinkedIn 3 · Instagram 3 · X 7** piezas por semana. Son 13 aprobaciones semanales, unos 20–30 minutos de revisión. Conviene subir X a 2–3 diarias solo cuando el ritmo de aprobación esté cómodo.

**Horarios: son hipótesis, no hallazgos.** Los estudios públicos de 2026 se contradicen (para LinkedIn, unas fuentes reportan mejor desempeño entre 8 y 10 a. m. y otras entre 3 y 8 p. m.), provienen de empresas que venden programadores de contenido, y ninguno mide a esta audiencia. Por eso el sistema arranca con tres franjas por red y las rota para poder compararlas:

| Red | Franjas de prueba (hora de Colombia) | Razonamiento |
|---|---|---|
| LinkedIn | 07:45 · 12:15 · 17:30 | Inicio de jornada, almuerzo y cierre: los tres momentos de consulta profesional |
| Instagram | 12:30 · 19:00 · 20:30 | Almuerzo y noche, cuando el consumo es personal |
| X | 07:15 · 12:45 · 18:45 | Antes de la apertura de mercados, mediodía y cierre de la jornada informativa |

Tras 4–6 semanas, el analista compara tasas de interacción por franja y propone reemplazos. Con menos de ~8 piezas por franja, las diferencias son ruido y el informe lo dice.

### Matriz semanal de referencia

| Día | LinkedIn | Instagram | X |
|---|---|---|---|
| Lunes | | | Comentario: agenda económica de la semana |
| Martes | Análisis de coyuntura (07:45) | | Dato del día |
| Miércoles | | Carrusel educativo (19:00) | Hilo explicativo |
| Jueves | Carrusel: datos o planeación (12:15) | | Comentario de actualidad |
| Viernes | | Dato o infografía (12:30) | Reflexión |
| Sábado | Caso o pregunta de debate (rotar franja) | | Lectura recomendada (estudio) |
| Domingo | | Microexplicación (20:30) | Pregunta abierta |

El estratega la ajusta al calendario real: si el DANE publica un indicador el miércoles, la pieza de `economia` se mueve a ese día.

## 6. Manual de identidad visual

La identidad vive en `brand/brand.json` y la aplica `src/render/templates.js`. Las muestras están en `brand/muestras/` (se regeneran con `npm run muestras`).

**Concepto:** editorial contemporáneo. Dos planos (tinta y papel), una serif para pensar y una sans para explicar, y un único color de acento usado con disciplina.

### Paleta

| Rol | Nombre | HEX | RGB | Uso |
|---|---|---|---|---|
| Principal | Tinta | `#0E1A2B` | 14, 26, 43 | Fondos oscuros, titulares sobre papel |
| Principal | Papel | `#F4F1EA` | 244, 241, 234 | Fondo claro, texto sobre tinta |
| Acento | Bermellón | `#E4572E` | 228, 87, 46 | Cifra clave, firma, énfasis. Máx. ~10 % de la superficie |
| Secundario | Pizarra | `#3D5A80` | 61, 90, 128 | Series de datos, antetítulos |
| Secundario | Niebla | `#8A94A6` | 138, 148, 166 | Notas, fuentes, numeración |
| Secundario | Salvia | `#2A9D8F` | 42, 157, 143 | Segunda serie o variación positiva |
| Apoyo | Línea | `#D9D4C7` | 217, 212, 199 | Filetes y retículas |

### Tipografía y jerarquía

- **Titulares:** Georgia (serif, negrita). **Texto:** Segoe UI (sans). Son fuentes del sistema, lo que garantiza que el render sea idéntico siempre. Mejora recomendada: instalar *Source Serif 4* e *Inter* (libres) y ponerlas primero en `brand.json`.
- Jerarquía sobre lienzo de 1080 px: antetítulo 26 (mayúsculas, espaciado amplio) → titular 84 → subtítulo 38 → cuerpo 40 → cifra destacada hasta 230 → nota de fuente 24. Margen de 84 px. En otros tamaños todo escala proporcionalmente.

### Firma visual

Presente en todas las piezas: **filete bermellón** sobre el antetítulo (arriba a la izquierda), **cuadrado bermellón + nombre + usuario** al pie, y numeración `02 / 07` a la derecha en los carruseles.

### Plantillas

| Plantilla | Fondo | Uso |
|---|---|---|
| `portada` | Tinta | Apertura de carrusel y portada de reel (1080×1920) |
| `lamina` | Papel | Desarrollo: numeral, idea y texto breve |
| `dato` | Tinta | Una cifra protagonista con su contexto y fuente |
| `actualidad` | Papel | Tres filas: el hecho · por qué importa · qué implica |
| `grafico` | Papel | Barras horizontales o serie de tiempo, con fuente, unidad, fecha de consulta y método |
| `cita` | Papel | Cita o reflexión en serif cursiva |
| `cierre` | Tinta | Pregunta final y llamado a la conversación |

### Gráficos estadísticos

Etiqueta directa sobre cada barra o punto (sin leyendas ni ejes que descifrar); un solo elemento resaltado en bermellón; el título enuncia la conclusión, no el tema; pie obligatorio con fuente, unidad, fecha de consulta y nota metodológica. Máximo 10 barras o 24 puntos.

### Iconografía y fotografía

- **Iconos:** de línea, trazo uniforme de 2 px, sin relleno, en tinta o pizarra. Se usan poco; la tipografía hace el trabajo.
- **Fotografía:** solo propia o con licencia verificable. Tratamiento en duotono tinta/papel con bajo contraste, para que la foto nunca compita con el texto. Las plantillas actuales son tipográficas y no incluyen fotos; añadirlas es una extensión futura.
- **Se evita:** degradados, sombras, más de un acento por pieza, bloques de texto de más de ~220 caracteres por lámina, emojis en las piezas gráficas.
