// NutriMagic: función única de IA (Gemini). Acciones: "foto" (calorías de un plato), "plan" (menú del día) e "ideas" (3 recetas).
module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  const BASE_URL = ['https:', '', 'generativelanguage.googleapis.com', 'v1beta', 'models'].join('/');

  if (req.method === 'GET') return res.status(200).json({ ok: true, keyConfigured: Boolean(apiKey) });
  if (req.method !== 'POST') return res.status(405).json({ error: 'Usa POST.' });
  if (!apiKey) return res.status(500).json({ error: 'Falta GEMINI_API_KEY en Vercel.' });

  let ACC = '';
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const accion = String(body.accion || '');
    ACC = accion;
    const perfil = body.perfil || {};
    const resumenPerfil = describirPerfil(perfil);
    const prohibidos = String(perfil.noCome || '').toLowerCase().split(/,|;|\/|\n|\by\b|\be\b/).map(s => s.replace(/alergi[ao]s?( a)?|no como|no come|intoleran\w*( a)?/g, '').trim()).filter(s => s.length >= 3);
    const prohibidoTxt = prohibidos.length ? '\nALERGIAS / NO COME (PROHIBIDO, ni como ingrediente, salsa, derivado ni trazas): ' + prohibidos.join(', ') + '. Si un plato típico lo lleva, reemplázalo por otro.' : '';
    const ketoTxt = /keto/i.test(String(perfil.dieta || '')) ? '\nDIETA KETO (cetogénica) OBLIGATORIA: máximo ' + (perfil.metaCarb || 25) + ' g de carbohidratos en TODO el día. PROHIBIDO pan, marraqueta, hallulla, arroz, papas, fideos, legumbres, choclo, avena, cereales, azúcar, miel, jugos, frutas dulces y harinas. Usa carnes, pollo, pescado, huevos, quesos, palta, aceite de oliva, frutos secos y verduras bajas en carbohidratos. En cada plato indica los g de carbohidratos.' : '';

    let prompt = '';
    let imagen = null;
    let usarRazonamiento = false;

    if (accion === 'foto') {
      let { imageBase64, mimeType } = body;
      if (!imageBase64) return res.status(400).json({ error: 'No llegó la foto.' });
      if (imageBase64.includes(',')) {
        const p = imageBase64.split(',');
        if (!mimeType && p[0].includes(':')) mimeType = p[0].split(':')[1].split(';')[0];
        imageBase64 = p[1];
      }
      imagen = { mimeType: mimeType || 'image/jpeg', data: imageBase64 };
      const nota = String(body.nota || '').slice(0, 200);
      const correccion = String(body.correccion || '').slice(0, 300).trim();
      const previo = String(body.previo || '').slice(0, 400);
      const corrTxt = correccion ? `
CORRECCIÓN DEL USUARIO (MANDA SOBRE LO QUE SE VE EN LA FOTO): ${previo ? 'antes se estimó "' + previo + '", pero ' : ''}el usuario dice que en realidad es: "${correccion}".
Toma la corrección como la verdad aunque la foto parezca otra cosa: cambia el nombre, los alimentos, las cantidades, las kcal y los macros según lo que dice el usuario. Usa la foto solo para estimar el tamaño o la cantidad de lo que el usuario indica. Marca "es_comida": true.` : '';
      prompt = `Eres nutricionista experto en comida chilena y latinoamericana.
Analiza la foto del plato (o bebida/snack) y estima la cantidad REAL que aparece, no una porción estándar.
Método obligatorio:
1. Cuenta las unidades visibles (ej. 3 papas fritas sueltas, 2 rebanadas, media marraqueta). Si son pocas unidades, calcula solo esas.
2. Estima el tamaño usando referencias de la foto: plato llano ~26 cm, plato de postre ~20 cm, tenedor ~19 cm, cuchara ~15 cm, vaso ~250 ml, mano adulta ~18 cm, servilleta, envase, etc.
3. Estima los gramos de cada alimento según cuánto ocupa y su grosor, y recién ahí calcula kcal y macros por gramo.
4. Si se ve un envase con información nutricional o tamaño, úsalo.
Las fotos tienden a sobreestimar: si dudas entre dos pesos, elige el menor. Referencias: una presa de pollo sin hueso ~100 g, un bistec chico ~100 g, 1 taza de arroz cocido ~160 g, 1 papa mediana ~150 g, 1 marraqueta ~100 g, 1 rebanada de pan de molde ~28 g.
En "porcion" escribe la cantidad estimada en unidades y gramos (ej. "3 papas fritas, ~15 g").${nota ? '\nEl usuario agrega: "' + nota + '".' : ''}${corrTxt}
Responde SOLO un JSON con estas claves:
"nombre": nombre corto del plato (máx 40 caracteres),
"alimentos": arreglo de objetos {"nombre": string, "porcion": string (ej. "1 taza, 150 g"), "gramos": entero (peso estimado en g o ml), "kcal": entero},
"kcal": entero total,
"proteina": gramos enteros, "carbohidratos": gramos enteros, "grasa": gramos enteros,
"tamano": "pequeña" | "normal" | "grande" según la cantidad vista frente a una porción típica,
"comentario": una frase breve y amable (máx 120 caracteres) sobre qué tan bien encaja con su objetivo,
"es_comida": true/false (false si la foto no muestra comida).${prohibidos.length ? '\nSi el plato podría contener algo de esta lista de alergias del usuario (' + prohibidos.join(', ') + '), el comentario DEBE empezar con "⚠️ Ojo:" y decir cuál.' : ''}
Perfil del usuario: ${resumenPerfil}`;
    } else if (accion === 'plan') {
      usarRazonamiento = true;
      prompt = `Eres nutricionista chileno. Arma el menú de UN día para este usuario, con alimentos fáciles de encontrar en Chile (supermercado/feria) y respetando su tipo de dieta y enfermedades.
Perfil: ${resumenPerfil}
Meta diaria OBLIGATORIA: ${perfil.metaKcal} kcal (proteína ${perfil.metaProt} g, carbohidratos ${perfil.metaCarb} g, grasa ${perfil.metaGrasa} g).
Es el menú del DÍA COMPLETO: exactamente 5 comidas en este orden: Desayuno, Colación, Almuerzo, Once, Cena.
La suma de kcal de las 5 comidas DEBE quedar entre ${Math.round(perfil.metaKcal*0.95)} y ${Math.round(perfil.metaKcal*1.05)} kcal. Nunca menos. Ajusta las porciones para llegar.
Reparto guía: desayuno 25%, colación 10%, almuerzo 35%, once 15%, cena 15%.${prohibidoTxt}${ketoTxt}
Responde SOLO un JSON: {"comidas":[{"momento":string,"plato":string,"detalle":string con porciones en g o unidades,"kcal":entero}], "consejo": string breve (máx 160 caracteres)}.`;
    } else if (accion === 'corregir') {
      const previo = String(body.previo || '').slice(0, 1200);
      const corr = String(body.correccion || '').slice(0, 1200);
      if (!corr) return res.status(400).json({ error: 'Escribe la corrección.' });
      prompt = `Eres nutricionista experto en comida chilena y latinoamericana. Un usuario registró una comida y la IA la estimó así: ${previo}
El usuario la CORRIGE con estas palabras: "${corr}"
Reglas obligatorias:
1. La corrección del usuario MANDA. Si dice que algo NO tiene, elimínalo por completo de los alimentos y de las calorías.
2. Si el usuario dicta los ingredientes, la lista de "alimentos" debe ser SOLO esos ingredientes (puedes mantener las porciones estimadas antes para los que coincidan).
3. Si da cantidades, úsalas. Si no, mantén el tamaño del plato registrado; no lo agrandes.
4. Recalcula kcal y macros sumando los alimentos finales.
Responde SOLO un JSON con: "nombre" (máx 40 caracteres), "alimentos": [{"nombre","porcion","gramos": entero,"kcal": entero}], "kcal", "proteina", "carbohidratos", "grasa" (enteros), "comentario" (una frase breve), "es_comida": true.
Perfil del usuario: ${resumenPerfil}`;
    } else if (accion === 'semana') {
      prompt = `Eres nutricionista chileno. Arma el menú de 7 DÍAS (Lunes a Domingo) para este usuario, con alimentos fáciles de encontrar en supermercado o feria en Chile, respetando su tipo de dieta y enfermedades. Cada día debe tener platos DISTINTOS a los otros días.
Perfil: ${resumenPerfil}
Meta diaria OBLIGATORIA: ${perfil.metaKcal} kcal (proteína ${perfil.metaProt} g, carbohidratos ${perfil.metaCarb} g, grasa ${perfil.metaGrasa} g).
Cada día: exactamente 5 comidas en orden Desayuno, Colación, Almuerzo, Once, Cena. La suma de kcal de CADA día DEBE quedar entre ${Math.round(perfil.metaKcal*0.95)} y ${Math.round(perfil.metaKcal*1.05)} kcal.${prohibidoTxt}${ketoTxt}
Sé breve: "plato" máx 45 caracteres y "detalle" máx 60 caracteres con porciones.
Responde SOLO un JSON: {"dias":[{"dia":"Lunes","comidas":[{"momento":string,"plato":string,"detalle":string,"kcal":entero}]}],"consejo":string breve}.`;
    } else if (accion === 'pasos') {
      let { imageBase64, mimeType } = body;
      if (!imageBase64) return res.status(400).json({ error: 'No llegó la imagen.' });
      if (imageBase64.includes(',')) { const p = imageBase64.split(','); if (!mimeType && p[0].includes(':')) mimeType = p[0].split(':')[1].split(';')[0]; imageBase64 = p[1]; }
      imagen = { mimeType: mimeType || 'image/jpeg', data: imageBase64 };
      prompt = `La imagen es un pantallazo de una app de salud o contador de pasos (Google Fit, Samsung Health, Mi Fitness, reloj, etc.). Extrae los datos de HOY.
Responde SOLO un JSON: {"pasos": entero (0 si no aparece), "distancia_km": número o null, "kcal_activas": entero o null}.`;
    } else if (accion === 'ideas') {
      usarRazonamiento = true;
      const restantes = Number(body.restantes || 0);
      const momento = String(body.momento || 'cualquier comida').slice(0, 40);
      prompt = `Eres cocinero y nutricionista chileno. Propón 3 ideas de preparación distintas para ${momento}, sabrosas, fáciles y con ingredientes de Chile, respetando el tipo de dieta y enfermedades del usuario.${prohibidoTxt}${ketoTxt}${restantes > 0 ? ' Cada una idealmente cerca de ' + Math.round(Math.min(restantes, 900)) + ' kcal o menos.' : ''}
Perfil: ${resumenPerfil}
Responde SOLO un JSON: {"ideas":[{"nombre":string,"tiempo":string (ej. "20 min"),"kcal":entero,"proteina":entero,"ingredientes":[string],"pasos":[string, máx 5 pasos cortos]}]}.`;
    } else {
      return res.status(400).json({ error: 'Acción desconocida.' });
    }

    // 2.5-flash-lite y 2.0-flash ya no existen (404, 29-dic). Foto: modelo rápido con razonamiento mínimo.
    const modelos = accion === 'foto' ? ['gemini-flash-latest', 'gemini-flash-lite-latest', 'gemma-3-27b-it'] : ['gemini-flash-lite-latest', 'gemini-flash-latest', 'gemma-3-27b-it'];
    const T0 = Date.now();
    // foto usa el modelo más preciso primero (pedido de Marco 25-dic)
    const errores = [];
    async function ejecutar(pr) {
      if (accion === 'foto') {
        // Foto: se le pregunta a los dos modelos a la vez y gana el primero que responde bien (29-dic, Marco: muy lento).
        const carrera = ['gemini-flash-latest', 'gemini-flash-lite-latest'].map(m => llamar(m, pr, imagen, true).then(r => { if (r.ok) return { ok: true, model: m, data: r.data }; errores.push(r.error); throw new Error(r.error); }));
        try { return await Promise.any(carrera); } catch (e) {}
        const r = await llamar('gemma-3-27b-it', pr, imagen, true);
        if (r.ok) return { ok: true, model: 'gemma-3-27b-it', data: r.data };
        errores.push(r.error); return { ok: false };
      }
      for (const m of modelos) {
        let r = await llamar(m, pr, imagen, !usarRazonamiento);
        if (!r.ok && /503|high demand|overloaded/i.test(r.error)) { await new Promise(s => setTimeout(s, 1500)); r = await llamar(m, pr, imagen, !usarRazonamiento); }
        if (r.ok) return { ok: true, model: m, data: r.data };
        errores.push(r.error);
      }
      return { ok: false };
    }
    function problemas(data) {
      const out = [];
      if (accion === 'plan') {
        const meta = Number(perfil.metaKcal || 0);
        const tot = (data.comidas || []).reduce((a, x) => a + (Number(x.kcal) || 0), 0);
        if (meta && (tot < meta * 0.93 || tot > meta * 1.07)) out.push('La suma dio ' + tot + ' kcal y debe estar entre ' + Math.round(meta * 0.95) + ' y ' + Math.round(meta * 1.05) + ' kcal. Corrige las porciones.');
        if ((data.comidas || []).length < 5) out.push('Deben ser 5 comidas: Desayuno, Colación, Almuerzo, Once, Cena.');
      }
      if (accion === 'semana') {
        const meta = Number(perfil.metaKcal || 0); const dias = data.dias || [];
        if (dias.length < 7) out.push('Deben ser 7 días.');
        const malos = dias.filter(d => { const t = (d.comidas || []).reduce((a, x) => a + (Number(x.kcal) || 0), 0); return meta && (t < meta * 0.9 || t > meta * 1.1); }).map(d => d.dia);
        if (malos.length) out.push('Los días ' + malos.join(', ') + ' no suman entre ' + Math.round(meta * 0.95) + ' y ' + Math.round(meta * 1.05) + ' kcal. Corrige las porciones.');
      }
      if (prohibidos.length && accion !== 'foto' && accion !== 'pasos') {
        const txt = JSON.stringify(data).toLowerCase();
        const L = 'a-záéíóúüñ';
        const hits = prohibidos.filter(w => { const base = w.replace(/(es|s)$/, ''); const formas = [w, base, base + 's', base + 'es'].filter(x => x.length >= 3);
          return formas.some(f => new RegExp('(^|[^' + L + '])' + f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([^' + L + ']|$)').test(txt)); });
        if (hits.length) out.push('Incluiste alimentos PROHIBIDOS por alergia: ' + hits.join(', ') + '. Quítalos por completo.');
      }
      return out;
    }
    let pr = prompt, ultimo = null;
    for (let intento = 0; intento < 3; intento++) {
      const r = await ejecutar(pr);
      if (!r.ok) break;
      const prob = problemas(r.data);
      if (!prob.length) return res.status(200).json({ ok: true, model: r.model, ms: Date.now() - T0, data: r.data, avisos: errores });
      ultimo = { r, prob };
      pr = prompt + '\n\nTu respuesta anterior tuvo errores: ' + prob.join(' ') + ' Entrega una versión corregida.';
    }
    if (ultimo) {
      const alergia = ultimo.prob.some(p => /PROHIBIDOS/.test(p));
      if (alergia) return res.status(422).json({ error: 'La IA propuso algo con un alimento al que eres alérgico, así que no lo muestro. Pide otro de nuevo.' });
      if (accion === 'plan') {
        const meta = Number(perfil.metaKcal || 0), d = ultimo.r.data;
        const tot = (d.comidas || []).reduce((a, x) => a + (Number(x.kcal) || 0), 0);
        if (meta && tot > 0) { const f = meta / tot; (d.comidas || []).forEach(x => { x.kcal = Math.round((Number(x.kcal) || 0) * f); if (Math.abs(f - 1) > 0.07) x.detalle = (x.detalle || '') + (f > 1 ? ' (porción aumentada ×' : ' (porción reducida ×') + f.toFixed(1) + ')'; }); }
        return res.status(200).json({ ok: true, model: ultimo.r.model, data: d, avisos: errores.concat(ultimo.prob) });
      }
      if (accion === 'semana' && (ultimo.r.data.dias || []).length) {
        const meta = Number(perfil.metaKcal || 0);
        (ultimo.r.data.dias || []).forEach(d => { const t = (d.comidas || []).reduce((a, x) => a + (Number(x.kcal) || 0), 0); if (meta && t > 0) { const f = meta / t; if (Math.abs(f - 1) > 0.05) (d.comidas || []).forEach(x => { x.kcal = Math.round((Number(x.kcal) || 0) * f); x.detalle = (x.detalle || '') + (f > 1 ? ' (porción ×' : ' (porción ×') + f.toFixed(1) + ')'; }); } });
      }
      return res.status(200).json({ ok: true, model: ultimo.r.model, data: ultimo.r.data, avisos: errores.concat(ultimo.prob) });
    }
    return res.status(502).json({ error: 'La IA de Google está muy ocupada en este momento. Intenta de nuevo en unos minutos.', detalle: errores.join(' | ').slice(0, 400) });
  } catch (err) {
    const msg = ((err && err.message) || String(err)).replace(/key=[^&\s)]+/gi, 'key=***');
    return res.status(500).json({ error: 'Error interno: ' + msg });
  }

  function describirPerfil(p) {
    const partes = [];
    if (p.sexo) partes.push('sexo ' + p.sexo);
    if (p.edad) partes.push(p.edad + ' años');
    if (p.estatura) partes.push(p.estatura + ' cm');
    if (p.peso) partes.push(p.peso + ' kg');
    if (p.pesoMeta) partes.push('peso meta ' + p.pesoMeta + ' kg');
    if (p.objetivo) partes.push('objetivo: ' + p.objetivo);
    if (p.dieta) partes.push('dieta: ' + p.dieta);
    if (p.enfermedades) partes.push('enfermedades/condiciones: ' + p.enfermedades);
    if (p.noCome) partes.push('no come / alergias: ' + p.noCome);
    return partes.join(', ') || 'sin datos';
  }

  function parse(text) {
    const c = String(text || '').replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/\s*```$/i, '').trim();
    try { return JSON.parse(c); } catch {}
    const a = c.indexOf('{'), b = c.lastIndexOf('}');
    if (a !== -1 && b > a) { try { return JSON.parse(c.slice(a, b + 1)); } catch {} }
    return null;
  }

  async function llamar(model, prompt, imagen, sinRazonar) {
    const url = BASE_URL + '/' + encodeURIComponent(model) + ':generateContent?key=' + encodeURIComponent(apiKey);
    const parts = [{ text: prompt }];
    if (imagen) parts.push({ inlineData: imagen });
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ACC === 'semana' ? 60000 : (ACC === 'foto' ? 15000 : 30000));
    let resp;
    try {
      resp = await fetch(url, {
        signal: ctrl.signal,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts }],
          generationConfig: /^gemma/.test(model) ? { temperature: 0.4, maxOutputTokens: 8192 } : {
            temperature: 0.4,
            maxOutputTokens: 8192,
            responseMimeType: 'application/json',
            ...(/-latest$|gemini-3/.test(model) ? { thinkingConfig: { thinkingLevel: sinRazonar ? 'minimal' : 'low' } } : { thinkingConfig: { thinkingBudget: sinRazonar ? 0 : 1024 } })
          }
        })
      });
    } catch (e) {
      clearTimeout(timer);
      return { ok: false, error: model + ': ' + (e && e.name === 'AbortError' ? 'tardó mucho' : String(e).slice(0, 60)) };
    }
    clearTimeout(timer);
    if (!resp.ok) {
      const t = await resp.text();
      if (sinRazonar && resp.status === 400) return llamar(model, prompt, imagen, false);
      let d = 'HTTP ' + resp.status;
      try { d += ': ' + JSON.parse(t).error.message; } catch {}
      return { ok: false, error: model + ': ' + d.slice(0, 100) };
    }
    const j = await resp.json();
    const cand = j && j.candidates ? j.candidates[0] : null;
    const ps = cand && cand.content && Array.isArray(cand.content.parts) ? cand.content.parts : [];
    const txt = ps.filter(p => !p.thought && typeof p.text === 'string').map(p => p.text).join('\n').trim()
      || ps.filter(p => typeof p.text === 'string').map(p => p.text).join('\n').trim();
    const data = parse(txt);
    if (data && typeof data === 'object') return { ok: true, data };
    return { ok: false, error: model + ': respuesta inválida' };
  }
};
