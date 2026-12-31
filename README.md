# Monitor web con IA

Vigila páginas web, descarta el ruido y avisa de los cambios de precio, plazo o requisito, con la cita que los respalda.

**[Abrir la demo](https://gonzalezulises.github.io/monitor-web-agente/)** · Las páginas son ficticias y se pueden editar para ver cómo cambia el resultado.

![Monitor web](public/og.png)

## Cómo funciona

1. **Lee** el texto visible de la página, sin menús, scripts ni texto oculto.
2. **Compara** con la versión guardada y descarta contadores, fechas de actualización y bloques que solo se movieron.
3. **Clasifica** lo que queda con Claude, según lo que interesa de esa página.
4. **Comprueba** la respuesta: la cita y las cifras tienen que estar en la página.
5. **Avisa** por consola y, si se configura, por un webhook.

## Qué pasa cuando algo falla

- **La IA no responde o se salta un cambio:** clasifican las reglas y el aviso lo dice.
- **La cita o una cifra no está en la página:** el cambio se avisa marcado para revisar.
- **La página da órdenes a sistemas automáticos:** se marca para revisar. El modelo no tiene herramientas ni puede hacer nada más que clasificar.
- **La página llega casi vacía o con error:** se avisa y se conserva la copia anterior.
- **El aviso no se entrega:** no se guarda la versión nueva, así que la próxima corrida lo repite.

## Usarlo

```bash
npm ci
ant auth login   # o define ANTHROPIC_API_KEY; la CLI ant se instala desde https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
cp paginas.ejemplo.json paginas.json
node src/cli.ts paginas.json            # clasifica con Claude
node src/cli.ts paginas.json --reglas   # clasifica sin IA ni credenciales
```

La primera corrida guarda la versión de partida. `AVISO_URL` envía el aviso como `{"text": "…"}` a un webhook. Necesita Node 24.

El modelo es Claude Opus 5.6, que exige retención de datos de 30 días. Se cambia en `src/claude.ts`.

## Límites

Lee el HTML que entrega el servidor: no ejecuta JavaScript, no inicia sesión y no resuelve captchas. La demo del navegador clasifica solo con reglas.

## Desarrollo

```bash
npm ci
npm run dev      # abre la demo en local
npm run check    # pruebas, tipos y compilación
```

## Licencia

MIT. Las tipografías de `public/fonts` conservan su licencia OFL.
