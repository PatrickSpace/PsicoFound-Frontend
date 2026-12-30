const native = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  if (typeof url !== 'string' || !url.startsWith('https://api.openai.com/')) {
    return native(url, options);
  }
  if (!['https://api.openai.com/v1/responses',
    'https://api.openai.com/v1/responses/input_tokens'].includes(url) ||
    options.method !== 'POST' || options.redirect !== 'error' ||
    !options.signal || options.headers.Authorization !== 'Bearer synthetic-key') {
    throw new Error('Synthetic transport rejected');
  }
  const body = JSON.parse(options.body);
  if (body.model !== 'synthetic-model') throw new Error('Unexpected model');
  if (url.endsWith('/input_tokens')) {
    return new Response(JSON.stringify({input_tokens: 40}), {status:200});
  }
  if (body.store !== false || body.max_output_tokens !== 96 ||
      body.reasoning?.effort !== 'low') throw new Error('Unexpected payload');
  return new Response(JSON.stringify({id:'resp_synthetic', status:'completed',
    model:'synthetic-model', usage:{input_tokens:40, output_tokens:10,
      total_tokens:50, input_tokens_details:{cached_tokens:5},
      output_tokens_details:{reasoning_tokens:2}}, output:[{type:'message',
      role:'assistant',content:[{type:'output_text',text:'Respuesta sintética.'}]}]}), {status:200});
};
