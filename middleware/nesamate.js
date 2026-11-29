import { supabase } from '../supabase.js';
import { createSession } from './auth.js';

const BASE = 'https://nesamate.vercel.app';
const message = 'Silakan masuk melalui aplikasi NesaMate';
export async function nesamateLogin(req, res) {
  res.set({'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});
  const token = req.body?.token;
  if (typeof token !== 'string' || !/^[A-Za-z0-9._~-]{1,8192}$/.test(token))
    return res.status(400).json({error:message});
  const key = process.env.NESAMATE_POS_KEY?.trim();
  if (!key || process.env.NESAMATE_BASE_URL !== BASE || process.env.NESAMATE_POST_ID !== '5')
    return res.status(503).json({error:'Integrasi NesaMate belum dikonfigurasi.'});
  try {
    const response = await fetch(BASE + '/api/pos/verify', {
      method:'POST', redirect:'error', signal:AbortSignal.timeout(5000),
      headers:{'Content-Type':'application/json','x-pos-key':key},
      body:JSON.stringify({token})
    });
    if ([400,401,403,410,422].includes(response.status))
      return res.status(401).json({error:'Token tidak valid atau kedaluwarsa. Buka kembali Pos 5 melalui NesaMate.'});
    if (!response.ok) throw new Error('upstream unavailable');
    const identity = await response.json();
    if (identity.valid !== true || identity.post_id !== 5 || !Number.isSafeInteger(identity.visitor_id) || identity.visitor_id <= 0 || typeof identity.display_name !== 'string' || !identity.display_name.trim() || identity.display_name.length > 200)
      return res.status(401).json({error:'Identitas NesaMate tidak valid.'});
    const visitor = identity.visitor_id;
    const name = identity.display_name.trim();
    const find = () => supabase.from('users').select('id,role,auth_provider').eq('nesamate_visitor_id',visitor).maybeSingle();
    let {data:user,error} = await find();
    if (error) throw error;
    if (!user) {
      // Email intentionally omitted: never merge legacy accounts by email.
      const result = await supabase.from('users').insert({id:`nesamate_${visitor}`,nesamate_visitor_id:visitor,name,email:null,age:null,auth_provider:'nesamate',role:'user'}).select('id,role,auth_provider').single();
      if (result.error?.code === '23505') {
        const retry = await find();
        if (retry.error) throw retry.error;
        user = retry.data;
      } else {
        if (result.error) throw result.error;
        user = result.data;
      }
    }
    if (!user || user.auth_provider !== 'nesamate' || user.role !== 'user')
      return res.status(409).json({error:'Profil NesaMate memerlukan pemeriksaan administrator.'});
    const update = await supabase.from('users').update({name,last_active:new Date().toISOString()}).eq('id',user.id);
    if (update.error) throw update.error;
    await createSession(user.id,res);
    return res.json({success:true});
  } catch {
    console.error('[NESAMATE] Verification or session creation failed');
    return res.status(503).json({error:'NesaMate atau database sedang tidak tersedia. Silakan coba kembali.'});
  }
}
