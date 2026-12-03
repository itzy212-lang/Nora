import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
// Removed 2 Dec 2026: nothing in Nora calls this any more (the app uses /api/ely-smart). It is switched off rather than
// deleted because the function list has no delete here; it can be deleted from the Supabase dashboard.
Deno.serve(() => new Response('Removed', { status: 410 }));
