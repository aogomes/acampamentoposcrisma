// Supabase Edge Function: google-drive-galeria
// Integração segura entre a Galeria do Acampamento Pós-Crisma e o Google Drive
// Conta alvo: OAuth 2.0 (ex: acampamentopsmp2022@gmail.com) via Secrets do Supabase
//
// Secrets necessários no Supabase (Edge Functions -> Secrets):
// - GOOGLE_CLIENT_ID
// - GOOGLE_CLIENT_SECRET
// - GOOGLE_REFRESH_TOKEN
// - GOOGLE_DRIVE_ROOT_FOLDER_ID
//
// Deploy recomendado (necessário --no-verify-jwt por conta do endpoint GET ?action=stream assinado por HMAC):
// supabase functions deploy google-drive-galeria --no-verify-jwt

import { createClient } from 'npm:@supabase/supabase-js@2';

const MAX_FOTO_BYTES = 25 * 1024 * 1024;   // 25 MB
const MAX_VIDEO_BYTES = 250 * 1024 * 1024; // 250 MB
const STREAM_TTL_SECONDS = 30 * 60;        // 30 minutos

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, range',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function getRequiredEnv(name: string): string {
  const val = Deno.env.get(name);
  if (!val) {
    throw new Error(`Variável de ambiente obrigatória ausente na Edge Function: ${name}`);
  }
  return val;
}

// ============================================================================
// HMAC-SHA256 para URLs temporárias de visualização privada/pendente
// ============================================================================
async function signStreamParams(fileId: string, mode: string, exp: number): Promise<string> {
  const secret = Deno.env.get('GALERIA_SIGNING_SECRET') || getRequiredEnv('GOOGLE_CLIENT_SECRET');
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const data = encoder.encode(`${fileId}:${mode}:${exp}`);
  const sigBuffer = await crypto.subtle.sign('HMAC', key, data);
  return Array.from(new Uint8Array(sigBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function verifyStreamSignature(fileId: string, mode: string, exp: number, sig: string): Promise<boolean> {
  if (!fileId || !mode || !exp || !sig) return false;
  if (Math.floor(Date.now() / 1000) > exp) return false;
  const expected = await signStreamParams(fileId, mode, exp);
  if (expected.length !== sig.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= expected.charCodeAt(i) ^ sig.charCodeAt(i);
  }
  return diff === 0;
}

// ============================================================================
// Google OAuth 2.0 & Drive API Helpers
// ============================================================================
async function getGoogleAccessToken(): Promise<string> {
  const clientId = getRequiredEnv('GOOGLE_CLIENT_ID');
  const clientSecret = getRequiredEnv('GOOGLE_CLIENT_SECRET');
  const refreshToken = getRequiredEnv('GOOGLE_REFRESH_TOKEN');

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });

  const data = await res.json();
  if (!res.ok || !data.access_token) {
    throw new Error(`Falha ao autenticar no Google Drive: ${data.error_description || data.error || res.statusText}`);
  }
  return data.access_token;
}

async function findOrCreateFolder(
  accessToken: string,
  folderName: string,
  parentId: string
): Promise<string> {
  const safeName = folderName.replace(/'/g, "\\'").trim() || 'Evento';
  const query = `name = '${safeName}' and mimeType = 'application/vnd.google-apps.folder' and '${parentId}' in parents and trashed = false`;

  const searchRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(query)}&fields=files(id,name)&pageSize=1`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );

  if (searchRes.ok) {
    const searchData = await searchRes.json();
    if (searchData.files && searchData.files.length > 0) {
      return searchData.files[0].id;
    }
  }

  const createRes = await fetch('https://www.googleapis.com/drive/v3/files?fields=id', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: safeName,
      mimeType: 'application/vnd.google-apps.folder',
      parents: [parentId],
    }),
  });

  const created = await createRes.json();
  if (!createRes.ok || !created.id) {
    throw new Error(`Erro ao criar pasta "${safeName}" no Google Drive: ${created.error?.message || createRes.statusText}`);
  }
  return created.id;
}

async function setFolderPublicReadable(
  accessToken: string,
  folderId: string,
  isPublic: boolean
): Promise<void> {
  const listRes = await fetch(
    `https://www.googleapis.com/drive/v3/files/${folderId}/permissions?fields=permissions(id,type,role)`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );

  const listData = listRes.ok ? await listRes.json() : { permissions: [] };
  const anyonePerms = (listData.permissions || []).filter(
    (p: { type: string }) => p.type === 'anyone'
  );

  if (isPublic) {
    if (anyonePerms.length === 0) {
      const addRes = await fetch(
        `https://www.googleapis.com/drive/v3/files/${folderId}/permissions`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ role: 'reader', type: 'anyone' }),
        }
      );
      if (!addRes.ok) {
        const err = await addRes.json().catch(() => ({}));
        throw new Error(`Erro ao liberar permissão da pasta no Drive: ${err.error?.message || addRes.statusText}`);
      }
    }
  } else {
    for (const perm of anyonePerms) {
      const delRes = await fetch(
        `https://www.googleapis.com/drive/v3/files/${folderId}/permissions/${perm.id}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${accessToken}` },
        }
      );
      if (!delRes.ok && delRes.status !== 404) {
        const err = await delRes.json().catch(() => ({}));
        throw new Error(`Erro ao privar pasta no Drive: ${err.error?.message || delRes.statusText}`);
      }
    }
  }
}

async function ensureEventoFolders(
  supabaseAdmin: ReturnType<typeof createClient>,
  accessToken: string,
  eventoId: string
) {
  const { data: evento, error } = await supabaseAdmin
    .from('apc_evento')
    .select('id, descricao, galeria_privada, drive_folder_id, drive_aprovados_folder_id, drive_pendentes_folder_id')
    .eq('id', eventoId)
    .single();

  if (error || !evento) {
    throw new Error('Evento não encontrado.');
  }

  const rootFolderId = getRequiredEnv('GOOGLE_DRIVE_ROOT_FOLDER_ID');
  let eventoFolderId = evento.drive_folder_id;
  let aprovadosFolderId = evento.drive_aprovados_folder_id;
  let pendentesFolderId = evento.drive_pendentes_folder_id;
  let needsDbUpdate = false;

  if (!eventoFolderId) {
    eventoFolderId = await findOrCreateFolder(accessToken, evento.descricao || `Evento ${evento.id}`, rootFolderId);
    needsDbUpdate = true;
  }

  if (!aprovadosFolderId) {
    aprovadosFolderId = await findOrCreateFolder(accessToken, 'Aprovados', eventoFolderId);
    await setFolderPublicReadable(accessToken, aprovadosFolderId, !evento.galeria_privada);
    needsDbUpdate = true;
  }

  if (!pendentesFolderId) {
    pendentesFolderId = await findOrCreateFolder(accessToken, 'Pendentes', eventoFolderId);
    await setFolderPublicReadable(accessToken, pendentesFolderId, false);
    needsDbUpdate = true;
  }

  if (needsDbUpdate) {
    await supabaseAdmin
      .from('apc_evento')
      .update({
        drive_folder_id: eventoFolderId,
        drive_aprovados_folder_id: aprovadosFolderId,
        drive_pendentes_folder_id: pendentesFolderId,
      })
      .eq('id', evento.id);
  }

  return {
    evento,
    eventoFolderId,
    aprovadosFolderId,
    pendentesFolderId,
  };
}

async function moveDriveFile(
  accessToken: string,
  fileId: string,
  targetFolderId: string
): Promise<void> {
  const metaRes = await fetch(
    `https://www.googleapis.com/drive/v3/files/${fileId}?fields=parents`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (!metaRes.ok) {
    throw new Error('Arquivo não encontrado no Google Drive.');
  }
  const meta = await metaRes.json();
  const previousParents = (meta.parents || []).filter((p: string) => p !== targetFolderId);

  if ((meta.parents || []).includes(targetFolderId) && previousParents.length === 0) {
    return;
  }

  const params = new URLSearchParams({ addParents: targetFolderId });
  if (previousParents.length > 0) {
    params.set('removeParents', previousParents.join(','));
  }

  const moveRes = await fetch(
    `https://www.googleapis.com/drive/v3/files/${fileId}?${params.toString()}`,
    {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!moveRes.ok) {
    const err = await moveRes.json().catch(() => ({}));
    throw new Error(`Erro ao mover arquivo no Drive: ${err.error?.message || moveRes.statusText}`);
  }
}

// ============================================================================
// Autenticação do usuário no Supabase
// ============================================================================
async function authenticateUser(
  req: Request,
  supabaseAdmin: ReturnType<typeof createClient>
) {
  const authHeader = req.headers.get('Authorization') || '';
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!token) {
    throw new Error('UNAUTHORIZED');
  }

  const { data: userData, error: userError } = await supabaseAdmin.auth.getUser(token);
  if (userError || !userData?.user) {
    throw new Error('UNAUTHORIZED');
  }

  const user = userData.user;

  const [{ data: perfil }, { data: pessoa }] = await Promise.all([
    supabaseAdmin.from('apc_perfil').select('perfil, nome, email').eq('user_id', user.id).maybeSingle(),
    supabaseAdmin.from('apc_pessoa').select('id, nome, email').eq('user_id', user.id).maybeSingle(),
  ]);

  const isAdmin = perfil?.perfil === 'ADMIN';
  const isAdminOrGestor = isAdmin || perfil?.perfil === 'GESTOR';
  const nome = pessoa?.nome || perfil?.nome || user.user_metadata?.nome || user.email || 'Participante';

  return {
    user,
    perfil,
    pessoa,
    nome,
    email: user.email || perfil?.email || null,
    isAdmin,
    isAdminOrGestor,
  };
}

// ============================================================================
// Handler Principal
// ============================================================================
Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  const url = new URL(req.url);

  // --------------------------------------------------------------------------
  // GET ?action=stream&fileId=...&mode=thumb|media&exp=...&sig=...
  // Proxy autenticado por assinatura HMAC para mídias privadas ou pendentes
  // --------------------------------------------------------------------------
  if (req.method === 'GET' && url.searchParams.get('action') === 'stream') {
    try {
      const fileId = url.searchParams.get('fileId') || '';
      const mode = url.searchParams.get('mode') || 'media';
      const exp = Number(url.searchParams.get('exp') || '0');
      const sig = url.searchParams.get('sig') || '';

      const valid = await verifyStreamSignature(fileId, mode, exp, sig);
      if (!valid) {
        return new Response('Link expirado ou inválido.', { status: 403, headers: corsHeaders });
      }

      const accessToken = await getGoogleAccessToken();

      if (mode === 'thumb') {
        const metaRes = await fetch(
          `https://www.googleapis.com/drive/v3/files/${fileId}?fields=thumbnailLink,mimeType`,
          { headers: { Authorization: `Bearer ${accessToken}` } }
        );
        if (metaRes.ok) {
          const meta = await metaRes.json();
          if (meta.thumbnailLink) {
            const highResThumb = meta.thumbnailLink.replace(/=s\d+$/, '=s800');
            const candidates =
              highResThumb !== meta.thumbnailLink
                ? [highResThumb, meta.thumbnailLink]
                : [meta.thumbnailLink];

            for (const thumbUrl of candidates) {
              // Tenta primeiro sem Authorization (URLs lh3.googleusercontent.com costumam rejeitar Bearer)
              let thumbRes = await fetch(thumbUrl);
              if (!thumbRes.ok) {
                thumbRes = await fetch(thumbUrl, {
                  headers: { Authorization: `Bearer ${accessToken}` },
                });
              }
              if (thumbRes.ok && thumbRes.body) {
                return new Response(thumbRes.body, {
                  status: 200,
                  headers: {
                    ...corsHeaders,
                    'Content-Type': thumbRes.headers.get('content-type') || 'image/jpeg',
                    'Cache-Control': 'private, max-age=600',
                  },
                });
              }
            }
          }
          // Se não houver thumbnailLink (ex.: imagem recém-enviada), faz fallback para o arquivo se for imagem
          if (!meta.mimeType?.startsWith('image/')) {
            return new Response('Miniatura em processamento.', { status: 404, headers: corsHeaders });
          }
        }
      }

      const rangeHeader = req.headers.get('range');
      const driveHeaders: Record<string, string> = {
        Authorization: `Bearer ${accessToken}`,
      };
      if (rangeHeader) {
        driveHeaders['Range'] = rangeHeader;
      }

      const mediaRes = await fetch(
        `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`,
        { headers: driveHeaders }
      );

      if (!mediaRes.ok && mediaRes.status !== 206) {
        return new Response('Arquivo indisponível.', { status: mediaRes.status, headers: corsHeaders });
      }

      const respHeaders: Record<string, string> = {
        ...corsHeaders,
        'Content-Type': mediaRes.headers.get('content-type') || 'application/octet-stream',
        'Cache-Control': 'private, max-age=300',
      };
      const contentLength = mediaRes.headers.get('content-length');
      const contentRange = mediaRes.headers.get('content-range');
      const acceptRanges = mediaRes.headers.get('accept-ranges');
      if (contentLength) respHeaders['Content-Length'] = contentLength;
      if (contentRange) respHeaders['Content-Range'] = contentRange;
      if (acceptRanges) respHeaders['Accept-Ranges'] = acceptRanges;

      return new Response(mediaRes.body, {
        status: mediaRes.status,
        headers: respHeaders,
      });
    } catch (err) {
      console.error('Erro no stream de mídia:', err);
      return new Response('Erro interno ao carregar mídia.', { status: 500, headers: corsHeaders });
    }
  }

  // --------------------------------------------------------------------------
  // POST JSON: Ações autenticadas via JWT do Supabase
  // --------------------------------------------------------------------------
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Método não permitido.' }, 405);
  }

  try {
    const supabaseUrl = getRequiredEnv('SUPABASE_URL');
    const supabaseServiceRoleKey = getRequiredEnv('SUPABASE_SERVICE_ROLE_KEY');
    const supabaseAdmin = createClient(supabaseUrl, supabaseServiceRoleKey);

    let authCtx;
    try {
      authCtx = await authenticateUser(req, supabaseAdmin);
    } catch {
      return jsonResponse({ error: 'Sessão inválida ou expirada. Faça login novamente.' }, 401);
    }

    const body = await req.json();
    const { action } = body || {};

    // 1. INICIAR UPLOAD (Resumable Upload direto navegador -> Google Drive)
    if (action === 'init-upload') {
      const { evento_id, nome_arquivo, mime_type, tamanho_bytes } = body;

      if (!evento_id || !nome_arquivo || !mime_type) {
        return jsonResponse({ error: 'Parâmetros obrigatórios ausentes para iniciar o upload.' }, 400);
      }

      const isImage = typeof mime_type === 'string' && mime_type.startsWith('image/');
      const isVideo = typeof mime_type === 'string' && mime_type.startsWith('video/');
      if (!isImage && !isVideo) {
        return jsonResponse({ error: 'Formato não permitido. Envie apenas fotos (image/*) ou vídeos (video/*).' }, 400);
      }

      const sizeNum = Number(tamanho_bytes || 0);
      const limite = isVideo ? MAX_VIDEO_BYTES : MAX_FOTO_BYTES;
      if (sizeNum > limite) {
        const limiteMb = Math.round(limite / (1024 * 1024));
        return jsonResponse({ error: `Arquivo muito grande. O limite para ${isVideo ? 'vídeos' : 'fotos'} é de ${limiteMb} MB.` }, 400);
      }

      const accessToken = await getGoogleAccessToken();
      const { aprovadosFolderId, pendentesFolderId } = await ensureEventoFolders(
        supabaseAdmin,
        accessToken,
        evento_id
      );

      // ADMIN/GESTOR já publica direto em Aprovados; demais usuários vão para Pendentes
      const targetFolderId = authCtx.isAdminOrGestor ? aprovadosFolderId : pendentesFolderId;
      const statusInicial = authCtx.isAdminOrGestor ? 'APROVADO' : 'PENDENTE';

      const originHeader = req.headers.get('origin') || '*';
      const initHeaders: Record<string, string> = {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': mime_type,
      };
      if (sizeNum > 0) {
        initHeaders['X-Upload-Content-Length'] = String(sizeNum);
      }
      if (originHeader && originHeader !== '*') {
        initHeaders['Origin'] = originHeader;
      }

      const safeFileName = String(nome_arquivo).slice(0, 180);
      const initRes = await fetch(
        'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,mimeType,size',
        {
          method: 'POST',
          headers: initHeaders,
          body: JSON.stringify({
            name: safeFileName,
            parents: [targetFolderId],
            description: `Enviado por ${authCtx.nome} (${authCtx.email || authCtx.user.id})`,
          }),
        }
      );

      const uploadUrl = initRes.headers.get('location');
      if (!initRes.ok || !uploadUrl) {
        const errBody = await initRes.text().catch(() => '');
        throw new Error(`Falha ao iniciar sessão de upload no Google Drive: ${errBody || initRes.statusText}`);
      }

      return jsonResponse({
        uploadUrl,
        statusInicial,
        tipoMidia: isVideo ? 'VIDEO' : 'FOTO',
      });
    }

    // 2. CONFIRMAR UPLOAD (grava autoria e metadados em apc_midia)
    if (action === 'confirm-upload') {
      const { evento_id, drive_file_id, nome_arquivo, mime_type, tamanho_bytes, legenda } = body;

      if (!evento_id || !drive_file_id || !nome_arquivo || !mime_type) {
        return jsonResponse({ error: 'Dados incompletos para confirmar o envio.' }, 400);
      }

      const isVideo = String(mime_type).startsWith('video/');
      const tipoMidia = isVideo ? 'VIDEO' : 'FOTO';
      const status = authCtx.isAdminOrGestor ? 'APROVADO' : 'PENDENTE';

      const insertPayload: Record<string, unknown> = {
        evento_id,
        user_id: authCtx.user.id,
        pessoa_id: authCtx.pessoa?.id || null,
        enviado_por_nome: authCtx.nome,
        enviado_por_email: authCtx.email,
        drive_file_id,
        nome_arquivo: String(nome_arquivo).slice(0, 200),
        tipo_midia: tipoMidia,
        mime_type,
        tamanho_bytes: Number(tamanho_bytes || 0),
        legenda: legenda ? String(legenda).trim().slice(0, 500) : null,
        status,
      };

      if (authCtx.isAdminOrGestor) {
        insertPayload.aprovado_por = authCtx.user.id;
        insertPayload.aprovado_por_nome = authCtx.nome;
        insertPayload.aprovado_em = new Date().toISOString();
      }

      const { data: saved, error: dbErr } = await supabaseAdmin
        .from('apc_midia')
        .insert([insertPayload])
        .select('*')
        .single();

      if (dbErr) throw dbErr;

      return jsonResponse({ midia: saved });
    }

    // 3. MODERAR (APROVAR / REJEITAR / RETORNAR PARA PENDENTE) — somente ADMIN/GESTOR
    if (action === 'moderate') {
      if (!authCtx.isAdminOrGestor) {
        return jsonResponse({ error: 'Apenas administradores e gestores podem moderar a galeria.' }, 403);
      }

      const { midia_id, decisao } = body;
      if (!midia_id || !['APROVADO', 'REJEITADO', 'PENDENTE'].includes(decisao)) {
        return jsonResponse({ error: 'Parâmetros inválidos para moderação.' }, 400);
      }

      const { data: midia, error: midiaErr } = await supabaseAdmin
        .from('apc_midia')
        .select('*')
        .eq('id', midia_id)
        .single();

      if (midiaErr || !midia) {
        return jsonResponse({ error: 'Mídia não encontrada.' }, 404);
      }

      const accessToken = await getGoogleAccessToken();
      const { aprovadosFolderId, pendentesFolderId } = await ensureEventoFolders(
        supabaseAdmin,
        accessToken,
        midia.evento_id
      );

      const targetFolderId = decisao === 'APROVADO' ? aprovadosFolderId : pendentesFolderId;
      await moveDriveFile(accessToken, midia.drive_file_id, targetFolderId);

      const updateData =
        decisao === 'APROVADO'
          ? {
              status: 'APROVADO',
              aprovado_por: authCtx.user.id,
              aprovado_por_nome: authCtx.nome,
              aprovado_em: new Date().toISOString(),
            }
          : {
              status: decisao,
              aprovado_por: authCtx.user.id,
              aprovado_por_nome: authCtx.nome,
              aprovado_em: null,
            };

      const { data: updated, error: updErr } = await supabaseAdmin
        .from('apc_midia')
        .update(updateData)
        .eq('id', midia_id)
        .select('*')
        .single();

      if (updErr) throw updErr;

      return jsonResponse({ midia: updated });
    }

    // 3B. MODERAR EM LOTE (APROVAR / REJEITAR / RETORNAR PARA PENDENTE) — somente ADMIN/GESTOR
    if (action === 'moderate-batch') {
      if (!authCtx.isAdminOrGestor) {
        return jsonResponse({ error: 'Apenas administradores e gestores podem moderar a galeria.' }, 403);
      }

      const rawIds: string[] = Array.isArray(body.midia_ids) ? body.midia_ids.filter(Boolean).slice(0, 50) : [];
      const uniqueIds = [...new Set(rawIds)];
      const { decisao } = body;

      if (uniqueIds.length === 0 || !['APROVADO', 'REJEITADO', 'PENDENTE'].includes(decisao)) {
        return jsonResponse({ error: 'Parâmetros inválidos para moderação em lote.' }, 400);
      }

      const { data: midias, error: midiasErr } = await supabaseAdmin
        .from('apc_midia')
        .select('*')
        .in('id', uniqueIds);

      if (midiasErr) throw midiasErr;
      if (!midias || midias.length === 0) {
        return jsonResponse({ updated: [], failed: [] });
      }

      const accessToken = await getGoogleAccessToken();
      const folderCache = new Map<string, { aprovadosFolderId: string; pendentesFolderId: string }>();

      const getFoldersForEvento = async (evId: string) => {
        if (!folderCache.has(evId)) {
          const folders = await ensureEventoFolders(supabaseAdmin, accessToken, evId);
          folderCache.set(evId, {
            aprovadosFolderId: folders.aprovadosFolderId,
            pendentesFolderId: folders.pendentesFolderId,
          });
        }
        return folderCache.get(evId)!;
      };

      const nowIso = new Date().toISOString();
      const updated: unknown[] = [];
      const failed: Array<{ id: string; nome_arquivo: string; error: string }> = [];

      // Processa em pequenos lotes paralelos para evitar rate limit do Google Drive
      const CONCURRENCY = 5;
      for (let i = 0; i < midias.length; i += CONCURRENCY) {
        const slice = midias.slice(i, i + CONCURRENCY);
        const results = await Promise.allSettled(
          slice.map(async (midia) => {
            const folders = await getFoldersForEvento(midia.evento_id);
            const targetFolderId =
              decisao === 'APROVADO' ? folders.aprovadosFolderId : folders.pendentesFolderId;

            await moveDriveFile(accessToken, midia.drive_file_id, targetFolderId);

            const updateData =
              decisao === 'APROVADO'
                ? {
                    status: 'APROVADO',
                    aprovado_por: authCtx.user.id,
                    aprovado_por_nome: authCtx.nome,
                    aprovado_em: nowIso,
                  }
                : {
                    status: decisao,
                    aprovado_por: authCtx.user.id,
                    aprovado_por_nome: authCtx.nome,
                    aprovado_em: null,
                  };

            const { data: savedRow, error: updErr } = await supabaseAdmin
              .from('apc_midia')
              .update(updateData)
              .eq('id', midia.id)
              .select('*')
              .single();

            if (updErr) throw updErr;
            return savedRow;
          })
        );

        results.forEach((res, idx) => {
          const midia = slice[idx];
          if (res.status === 'fulfilled') {
            updated.push(res.value);
          } else {
            failed.push({
              id: midia.id,
              nome_arquivo: midia.nome_arquivo,
              error: res.reason instanceof Error ? res.reason.message : 'Erro ao moderar arquivo.',
            });
          }
        });
      }

      return jsonResponse({ updated, failed });
    }

    // 3C. EDITAR LEGENDA (ADMIN/GESTOR pode editar qualquer mídia; autor pode editar seu envio PENDENTE)
    if (action === 'update-caption') {
      const { midia_id, legenda } = body;
      if (!midia_id) {
        return jsonResponse({ error: 'Informe midia_id.' }, 400);
      }

      const { data: midia, error: midiaErr } = await supabaseAdmin
        .from('apc_midia')
        .select('*')
        .eq('id', midia_id)
        .single();

      if (midiaErr || !midia) {
        return jsonResponse({ error: 'Mídia não encontrada.' }, 404);
      }

      const canEdit =
        authCtx.isAdminOrGestor ||
        (midia.user_id === authCtx.user.id && midia.status === 'PENDENTE');

      if (!canEdit) {
        return jsonResponse({ error: 'Você não tem permissão para editar a legenda deste arquivo.' }, 403);
      }

      const legendaLimpa = legenda ? String(legenda).trim().slice(0, 500) : null;

      const { data: updated, error: updErr } = await supabaseAdmin
        .from('apc_midia')
        .update({ legenda: legendaLimpa || null })
        .eq('id', midia_id)
        .select('*')
        .single();

      if (updErr) throw updErr;

      return jsonResponse({ midia: updated });
    }

    // 4. ALTERNAR GALERIA PRIVADA / ABERTA — somente ADMIN
    if (action === 'toggle-privacy') {
      if (!authCtx.isAdmin) {
        return jsonResponse({ error: 'Apenas administradores podem alterar a privacidade da galeria.' }, 403);
      }

      const { evento_id, privada } = body;
      if (!evento_id || typeof privada !== 'boolean') {
        return jsonResponse({ error: 'Parâmetros inválidos.' }, 400);
      }

      const accessToken = await getGoogleAccessToken();
      const { aprovadosFolderId } = await ensureEventoFolders(
        supabaseAdmin,
        accessToken,
        evento_id
      );

      // Atualiza permissão no Google Drive (revoga ou libera leitura pública da pasta Aprovados)
      await setFolderPublicReadable(accessToken, aprovadosFolderId, !privada);

      const { error: updErr } = await supabaseAdmin
        .from('apc_evento')
        .update({ galeria_privada: privada })
        .eq('id', evento_id);

      if (updErr) throw updErr;

      return jsonResponse({ evento_id, galeria_privada: privada });
    }

    // 5. EXCLUIR MÍDIA (move para a lixeira do Drive e remove do banco)
    if (action === 'delete') {
      const { midia_id } = body;
      if (!midia_id) {
        return jsonResponse({ error: 'Informe midia_id.' }, 400);
      }

      const { data: midia, error: midiaErr } = await supabaseAdmin
        .from('apc_midia')
        .select('*')
        .eq('id', midia_id)
        .single();

      if (midiaErr || !midia) {
        return jsonResponse({ error: 'Mídia não encontrada.' }, 404);
      }

      const canDelete =
        authCtx.isAdminOrGestor ||
        (midia.user_id === authCtx.user.id && midia.status === 'PENDENTE');

      if (!canDelete) {
        return jsonResponse({ error: 'Você não tem permissão para excluir este arquivo.' }, 403);
      }

      try {
        const accessToken = await getGoogleAccessToken();
        await fetch(`https://www.googleapis.com/drive/v3/files/${midia.drive_file_id}`, {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ trashed: true }),
        });
      } catch (driveErr) {
        console.warn('Aviso ao mover arquivo para lixeira do Drive:', driveErr);
      }

      const { error: delErr } = await supabaseAdmin.from('apc_midia').delete().eq('id', midia_id);
      if (delErr) throw delErr;

      return jsonResponse({ deleted: true, midia_id });
    }

    // 6. GERAR URLs ASSINADAS (para ADMIN/GESTOR ver mídias pendentes/privadas ou autor ver seu envio pendente)
    if (action === 'sign-media') {
      const midiaIds: string[] = Array.isArray(body.midia_ids) ? body.midia_ids.slice(0, 60) : [];
      if (midiaIds.length === 0) {
        return jsonResponse({ urls: {} });
      }

      const { data: midias, error: mErr } = await supabaseAdmin
        .from('apc_midia')
        .select('id, drive_file_id, user_id, status, evento_id, apc_evento(galeria_privada)')
        .in('id', midiaIds);

      if (mErr) throw mErr;

      const baseFnUrl = `${supabaseUrl}/functions/v1/google-drive-galeria`;
      const exp = Math.floor(Date.now() / 1000) + STREAM_TTL_SECONDS;
      const urls: Record<string, { thumbUrl: string; mediaUrl: string }> = {};

      for (const m of midias || []) {
        const eventoPrivado = Boolean((m as { apc_evento?: { galeria_privada?: boolean } }).apc_evento?.galeria_privada);
        const isAuthor = m.user_id === authCtx.user.id;
        const allowed =
          authCtx.isAdminOrGestor ||
          isAuthor ||
          (!eventoPrivado && m.status === 'APROVADO');

        if (!allowed) continue;

        const [thumbSig, mediaSig] = await Promise.all([
          signStreamParams(m.drive_file_id, 'thumb', exp),
          signStreamParams(m.drive_file_id, 'media', exp),
        ]);

        urls[m.id] = {
          thumbUrl: `${baseFnUrl}?action=stream&fileId=${encodeURIComponent(m.drive_file_id)}&mode=thumb&exp=${exp}&sig=${thumbSig}`,
          mediaUrl: `${baseFnUrl}?action=stream&fileId=${encodeURIComponent(m.drive_file_id)}&mode=media&exp=${exp}&sig=${mediaSig}`,
        };
      }

      return jsonResponse({ urls });
    }

    return jsonResponse({ error: `Ação desconhecida: ${action}` }, 400);
  } catch (err) {
    console.error('Erro na Edge Function google-drive-galeria:', err);
    const message = err instanceof Error ? err.message : 'Erro interno inesperado.';
    return jsonResponse({ error: message }, 500);
  }
});
