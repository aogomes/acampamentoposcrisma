import { supabase } from '../lib/supabase';

export const MAX_FOTO_BYTES = 25 * 1024 * 1024;   // 25 MB
export const MAX_VIDEO_BYTES = 250 * 1024 * 1024; // 250 MB

const EXT_TO_MIME = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  heic: 'image/heic',
  heif: 'image/heif',
  avif: 'image/avif',
  bmp: 'image/bmp',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  m4v: 'video/x-m4v',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
  '3gp': 'video/3gpp'
};

export const inferirMimeType = (file) => {
  if (file?.type) return file.type;
  const nome = String(file?.name || '');
  const ext = nome.includes('.') ? nome.split('.').pop().toLowerCase() : '';
  return EXT_TO_MIME[ext] || '';
};

export const LIMITE_BAIXA_QUALIDADE_BYTES = 1024 * 1024; // 1 MB

export const ehArquivoWhatsApp = (nomeArquivo) => {
  const nome = String(nomeArquivo || '').trim();
  if (!nome) return false;
  return (
    /^whatsapp[\s_-]*(image|video)/i.test(nome) ||
    /^(img|vid)-\d{8}-wa\d+/i.test(nome)
  );
};

export const obterSeloQualidadeMidia = (midia) => {
  if (!midia) return null;
  const isWhatsApp = ehArquivoWhatsApp(midia.nome_arquivo);
  const tamanho = Number(midia.tamanho_bytes || 0);
  const menorQue1Mb = tamanho > 0 && tamanho < LIMITE_BAIXA_QUALIDADE_BYTES;

  if (isWhatsApp) {
    return {
      tipo: 'WHATSAPP',
      label: 'WhatsApp',
      tooltip: menorQue1Mb
        ? 'Arquivo do WhatsApp menor que 1 MB (comprimido)'
        : 'Arquivo identificado pelo nome como salvo do WhatsApp (pode estar comprimido)'
    };
  }

  if (menorQue1Mb) {
    return {
      tipo: 'COMPRIMIDO',
      label: 'Comprimido',
      tooltip: 'Arquivo menor que 1 MB — possivelmente salvo do WhatsApp ou com resolução reduzida'
    };
  }

  return null;
};

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || '';
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || '';
const EDGE_FUNCTION_URL = `${supabaseUrl}/functions/v1/google-drive-galeria`;

export const formatarTamanhoArquivo = (bytes) => {
  const num = Number(bytes || 0);
  if (num <= 0) return '0 B';
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
  if (num < 1024 * 1024 * 1024) return `${(num / (1024 * 1024)).toFixed(1)} MB`;
  return `${(num / (1024 * 1024 * 1024)).toFixed(2)} GB`;
};

export const getDrivePublicThumbUrl = (fileId) =>
  `https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w800`;

export const getDrivePublicImageUrl = (fileId) =>
  `https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w2000`;

export const getDrivePublicVideoPreviewUrl = (fileId) =>
  `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/preview`;

export const getDrivePublicDownloadUrl = (fileId) =>
  `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}`;

async function invokeGaleriaFunction(payload) {
  const { data: sessionData } = await supabase.auth.getSession();
  const accessToken = sessionData?.session?.access_token;

  if (!accessToken) {
    throw new Error('Sua sessão expirou. Faça login novamente.');
  }

  let res;
  try {
    res = await fetch(EDGE_FUNCTION_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
        apikey: supabaseAnonKey
      },
      body: JSON.stringify(payload)
    });
  } catch {
    throw new Error(
      'Não foi possível conectar à função de integração do Google Drive. Verifique se a Edge Function "google-drive-galeria" foi publicada no Supabase.'
    );
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Erro na integração com o Google Drive (HTTP ${res.status}).`);
  }
  return data;
}

export const iniciarUploadMidia = async ({ eventoId, nomeArquivo, mimeType, tamanhoBytes }) => {
  return invokeGaleriaFunction({
    action: 'init-upload',
    evento_id: eventoId,
    nome_arquivo: nomeArquivo,
    mime_type: mimeType,
    tamanho_bytes: tamanhoBytes
  });
};

export const enviarArquivoParaDrive = (uploadUrl, file, onProgress, mimeType) => {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadUrl, true);
    xhr.setRequestHeader('Content-Type', mimeType || inferirMimeType(file) || 'application/octet-stream');

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && typeof onProgress === 'function') {
        const percent = Math.min(100, Math.round((event.loaded / event.total) * 100));
        onProgress(percent);
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const parsed = JSON.parse(xhr.responseText || '{}');
          if (!parsed.id) {
            reject(new Error('O Google Drive não retornou o identificador do arquivo enviado.'));
            return;
          }
          resolve(parsed);
        } catch {
          reject(new Error('Resposta inesperada do Google Drive após o upload.'));
        }
      } else {
        reject(new Error(`Falha ao enviar arquivo para o Google Drive (status ${xhr.status}).`));
      }
    };

    xhr.onerror = () => {
      reject(new Error('Erro de rede ao enviar o arquivo para o Google Drive. Verifique sua conexão.'));
    };

    xhr.onabort = () => {
      reject(new Error('Upload cancelado.'));
    };

    xhr.send(file);
  });
};

export const confirmarUploadMidia = async ({
  eventoId,
  driveFileId,
  nomeArquivo,
  mimeType,
  tamanhoBytes,
  legenda
}) => {
  return invokeGaleriaFunction({
    action: 'confirm-upload',
    evento_id: eventoId,
    drive_file_id: driveFileId,
    nome_arquivo: nomeArquivo,
    mime_type: mimeType,
    tamanho_bytes: tamanhoBytes,
    legenda: legenda || ''
  });
};

export const moderarMidia = async (midiaId, decisao) => {
  return invokeGaleriaFunction({
    action: 'moderate',
    midia_id: midiaId,
    decisao
  });
};

export const moderarMidiasEmLote = async (midiaIds, decisao) => {
  if (!midiaIds || midiaIds.length === 0) {
    return { updated: [], failed: [] };
  }

  const CHUNK_SIZE = 50;
  const updated = [];
  const failed = [];

  for (let i = 0; i < midiaIds.length; i += CHUNK_SIZE) {
    const chunk = midiaIds.slice(i, i + CHUNK_SIZE);
    const data = await invokeGaleriaFunction({
      action: 'moderate-batch',
      midia_ids: chunk,
      decisao
    });
    if (Array.isArray(data.updated)) updated.push(...data.updated);
    if (Array.isArray(data.failed)) failed.push(...data.failed);
  }

  return { updated, failed };
};

export const atualizarLegendaMidia = async (midiaId, legenda, { isAdminOrGestor = false } = {}) => {
  const legendaLimpa = legenda ? String(legenda).trim().slice(0, 500) : null;

  // ADMIN/GESTOR tem permissão direta por RLS para atualizar legenda no banco (instantâneo)
  if (isAdminOrGestor) {
    const { data, error } = await supabase
      .from('apc_midia')
      .update({ legenda: legendaLimpa || null })
      .eq('id', midiaId)
      .select('*')
      .single();

    if (error) throw error;
    return { midia: data };
  }

  // Autor editando seu próprio envio PENDENTE: usa a Edge Function com validação de autoria
  return invokeGaleriaFunction({
    action: 'update-caption',
    midia_id: midiaId,
    legenda: legendaLimpa || ''
  });
};

export const notificarAtualizacaoPendentesGaleria = () => {
  window.dispatchEvent(new CustomEvent('galeria-pendentes-atualizado'));
};

export const alternarPrivacidadeGaleria = async (eventoId, privada) => {
  return invokeGaleriaFunction({
    action: 'toggle-privacy',
    evento_id: eventoId,
    privada
  });
};

export const excluirMidia = async (midiaId) => {
  return invokeGaleriaFunction({
    action: 'delete',
    midia_id: midiaId
  });
};

export const gerarUrlsAssinadas = async (midiaIds) => {
  if (!midiaIds || midiaIds.length === 0) return {};
  const CHUNK_SIZE = 50;
  const merged = {};

  for (let i = 0; i < midiaIds.length; i += CHUNK_SIZE) {
    const chunk = midiaIds.slice(i, i + CHUNK_SIZE);
    const data = await invokeGaleriaFunction({
      action: 'sign-media',
      midia_ids: chunk
    });
    Object.assign(merged, data.urls || {});
  }

  return merged;
};
