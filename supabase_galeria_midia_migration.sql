-- ==============================================================================
-- GALERIA DE FOTOS E VÍDEOS INTEGRADA AO GOOGLE DRIVE
-- Tabelas afetadas: public.apc_evento (novas colunas) e public.apc_midia (nova)
-- Execute este script no SQL Editor do seu Dashboard Supabase
-- ==============================================================================

-- 1. Controle de privacidade da galeria e cache de pastas do Drive em apc_evento
ALTER TABLE public.apc_evento
  ADD COLUMN IF NOT EXISTS galeria_privada BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS drive_folder_id TEXT,
  ADD COLUMN IF NOT EXISTS drive_aprovados_folder_id TEXT,
  ADD COLUMN IF NOT EXISTS drive_pendentes_folder_id TEXT;

-- 2. Tabela de mídias compartilhadas (fotos e vídeos)
CREATE TABLE IF NOT EXISTS public.apc_midia (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),

  -- Vínculo com o evento
  evento_id UUID NOT NULL REFERENCES public.apc_evento(id) ON DELETE CASCADE,

  -- Quem compartilhou
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  pessoa_id UUID REFERENCES public.apc_pessoa(id) ON DELETE SET NULL,
  enviado_por_nome TEXT NOT NULL,
  enviado_por_email TEXT,

  -- Metadados do arquivo no Google Drive
  drive_file_id TEXT NOT NULL UNIQUE,
  nome_arquivo TEXT NOT NULL,
  tipo_midia TEXT NOT NULL CHECK (tipo_midia IN ('FOTO', 'VIDEO')),
  mime_type TEXT NOT NULL,
  tamanho_bytes BIGINT NOT NULL DEFAULT 0,
  legenda TEXT,

  -- Fluxo de moderação / aprovação
  status TEXT NOT NULL DEFAULT 'PENDENTE' CHECK (status IN ('PENDENTE', 'APROVADO', 'REJEITADO')),
  aprovado_por UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  aprovado_por_nome TEXT,
  aprovado_em TIMESTAMPTZ
);

-- Índices para performance na galeria e fila de moderação
CREATE INDEX IF NOT EXISTS idx_apc_midia_evento_status_created
  ON public.apc_midia (evento_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_apc_midia_user_id
  ON public.apc_midia (user_id);
CREATE INDEX IF NOT EXISTS idx_apc_midia_status
  ON public.apc_midia (status);

-- 3. Ativar Row Level Security (RLS)
ALTER TABLE public.apc_midia ENABLE ROW LEVEL SECURITY;

-- Limpar políticas anteriores (idempotente)
DROP POLICY IF EXISTS "ADMIN e GESTOR visualizam todas as midias" ON public.apc_midia;
DROP POLICY IF EXISTS "Usuarios visualizam midias quando galeria aberta" ON public.apc_midia;
DROP POLICY IF EXISTS "Usuarios podem registrar envio pendente" ON public.apc_midia;
DROP POLICY IF EXISTS "ADMIN e GESTOR podem gerenciar midias" ON public.apc_midia;
DROP POLICY IF EXISTS "Autor pode atualizar legenda do proprio envio pendente" ON public.apc_midia;
DROP POLICY IF EXISTS "Autor pode excluir proprio envio pendente" ON public.apc_midia;

-- 3.1 SELECT: ADMIN e GESTOR veem tudo (mesmo quando galeria_privada = true ou status = PENDENTE/REJEITADO)
CREATE POLICY "ADMIN e GESTOR visualizam todas as midias"
ON public.apc_midia FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.apc_perfil
    WHERE user_id = auth.uid() AND perfil IN ('ADMIN', 'GESTOR')
  )
);

-- 3.2 SELECT: Usuários comuns sempre visualizam seus próprios envios (mesmo com galeria privada);
-- mídias APROVADO de outros usuários só ficam visíveis quando a galeria do evento NÃO estiver privada
CREATE POLICY "Usuarios visualizam midias quando galeria aberta"
ON public.apc_midia FOR SELECT
TO authenticated
USING (
  user_id = (select auth.uid())
  OR (
    status = 'APROVADO'
    AND EXISTS (
      SELECT 1 FROM public.apc_evento e
      WHERE e.id = apc_midia.evento_id
        AND COALESCE(e.galeria_privada, false) = false
    )
  )
);

-- 3.3 INSERT: Qualquer usuário autenticado pode inserir seu próprio envio
-- (usuários comuns só podem inserir com status = 'PENDENTE'; ADMIN/GESTOR podem inserir já aprovado)
CREATE POLICY "Usuarios podem registrar envio pendente"
ON public.apc_midia FOR INSERT
TO authenticated
WITH CHECK (
  user_id = auth.uid()
  AND (
    status = 'PENDENTE'
    OR EXISTS (
      SELECT 1 FROM public.apc_perfil
      WHERE user_id = auth.uid() AND perfil IN ('ADMIN', 'GESTOR')
    )
  )
);

-- 3.4 UPDATE / DELETE: ADMIN e GESTOR têm controle completo de moderação e exclusão
CREATE POLICY "ADMIN e GESTOR podem gerenciar midias"
ON public.apc_midia FOR ALL
TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.apc_perfil
    WHERE user_id = auth.uid() AND perfil IN ('ADMIN', 'GESTOR')
  )
)
WITH CHECK (
  EXISTS (
    SELECT 1 FROM public.apc_perfil
    WHERE user_id = auth.uid() AND perfil IN ('ADMIN', 'GESTOR')
  )
);

-- 3.5 UPDATE: Autor pode editar seu próprio envio enquanto ainda estiver PENDENTE (sem alterar status)
CREATE POLICY "Autor pode atualizar legenda do proprio envio pendente"
ON public.apc_midia FOR UPDATE
TO authenticated
USING (
  user_id = auth.uid() AND status = 'PENDENTE'
)
WITH CHECK (
  user_id = auth.uid() AND status = 'PENDENTE'
);

-- 3.6 DELETE: Autor pode cancelar/excluir seu próprio envio enquanto ainda estiver PENDENTE
CREATE POLICY "Autor pode excluir proprio envio pendente"
ON public.apc_midia FOR DELETE
TO authenticated
USING (
  user_id = auth.uid() AND status = 'PENDENTE'
);

-- Notificar recarregamento do schema no PostgREST
NOTIFY pgrst, 'reload schema';
