// test-gateway.mjs — uji gateway bawaan ZAI.create() tanpa kredensial pengguna
import ZAI from 'z-ai-web-dev-sdk';

async function main() {
  try {
    const zai = await ZAI.create(); // tanpa argumen — gateway bawaan
    const completion = await zai.chat.completions.create({
      messages: [
        { role: 'user', content: 'Translate to Indonesian, reply only the translation: "The old library stood quietly at the edge of town."' },
      ],
      thinking: { type: 'disabled' },
    });
    const out = completion?.choices?.[0]?.message?.content;
    console.log('BUILTIN_GATEWAY_OK');
    console.log('reply:', String(out).slice(0, 200));
  } catch (e) {
    console.log('BUILTIN_GATEWAY_FAILED');
    console.log('error:', String(e?.message || e).slice(0, 400));
    process.exit(1);
  }
}
main();
