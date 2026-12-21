# Guia de Configuração — Galeria de Fotos e Vídeos (Google Drive + Supabase)

Conta Google configurada para armazenamento: **`acampamentopsmp@gmail.com`**

---

## Etapa 1 — Banco de Dados (Supabase SQL Editor)

1. Acesse o painel do seu projeto no **Supabase** → **SQL Editor**.
2. Abra e execute o conteúdo do arquivo `supabase_galeria_midia_migration.sql`.
3. Isso cria:
   - Colunas `galeria_privada`, `drive_folder_id`, `drive_aprovados_folder_id`, `drive_pendentes_folder_id` em `public.apc_evento`.
   - Tabela `public.apc_midia` com políticas RLS para:
     - Qualquer usuário logado poder enviar arquivos (que entram como `PENDENTE`).
     - Aprovação/rejeição/exclusão exclusiva para `ADMIN` e `GESTOR`.
     - Quando `galeria_privada = true`, usuários comuns visualizam apenas os próprios envios (enquanto `ADMIN`/`GESTOR` visualizam tudo).

---

## Etapa 2 — Criar a Pasta Raiz no Google Drive

1. Faça login no [Google Drive](https://drive.google.com) com **`acampamentopsmp2022@gmail.com`**.
2. Crie uma pasta chamada, por exemplo: `Acampamento Pós-Crisma - Galeria`.
3. Abra essa pasta e copie o **ID da pasta** na barra de endereços do navegador:
   - Exemplo de URL: `https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz`
   - O `GOOGLE_DRIVE_ROOT_FOLDER_ID` é: `1AbCdEfGhIjKlMnOpQrStUvWxYz`.
4. **Não precisa** criar subpastas manualmente: a Edge Function cria automaticamente `<Nome do Evento>/Aprovados` e `<Nome do Evento>/Pendentes`.

---

## Etapa 3 — Configurar OAuth 2.0 no Google Cloud Console

1. Acesse o [Google Cloud Console](https://console.cloud.google.com/) logado com **`acampamentopsmp2022@gmail.com`**.
2. Crie um projeto (ex.: `acampamento-psmp-galeria`) ou selecione um projeto existente.
3. No menu **APIs e serviços → Biblioteca**, procure por **Google Drive API** e clique em **Ativar**.
4. Vá em **APIs e serviços → Tela de permissão OAuth** (ou **Google Auth Platform → Público-alvo**):
   - Tipo de usuário: **Externo**.
   - Preencha o nome do app (ex.: `Acampamento Pós-Crisma`) e o e-mail `acampamentopsmp2022@gmail.com`.
   - **IMPORTANTE:** Clique em **Publicar aplicativo** (status **Em produção**).
     - *Se deixar "Em teste", o Google expira o Refresh Token a cada 7 dias.*
     - *Não é necessário passar pela revisão pública do Google: apenas você verá o aviso "App não verificado" na autorização única da Etapa 4.*
5. Vá em **APIs e serviços → Credenciais → Criar credenciais → ID do cliente OAuth**:
   - Tipo de aplicativo: **Aplicativo da Web**.
   - Em **URIs de redirecionamento autorizados**, adicione:
     ```
     https://developers.google.com/oauthplayground
     ```
   - Clique em **Criar** e salve:
     - `GOOGLE_CLIENT_ID`
     - `GOOGLE_CLIENT_SECRET`

---

## Etapa 4 — Gerar o `GOOGLE_REFRESH_TOKEN` (uma única vez)

1. Acesse o [Google OAuth 2.0 Playground](https://developers.google.com/oauthplayground/).
2. Clique no ícone de **Engrenagem (⚙)** no canto superior direito:
   - Marque **"Use your own OAuth credentials"**.
   - Cole o `GOOGLE_CLIENT_ID` e o `GOOGLE_CLIENT_SECRET`.
3. Na etapa **1 (Select & authorize APIs)**, digite no campo inferior de escopo:
   ```
   https://www.googleapis.com/auth/drive
   ```
   e clique em **Authorize APIs**.
4. Faça login com **`acampamentopsmp2022@gmail.com`**.
   - Se aparecer *"O Google não verificou este app"*, clique em **Avançado → Acessar Acampamento Pós-Crisma (não seguro)** e permita o acesso.
5. Na etapa **2 (Exchange authorization code for tokens)**, clique em **Exchange authorization code for tokens**.
6. Copie o valor do campo **`Refresh token`** — esse é o seu `GOOGLE_REFRESH_TOKEN`.

---

## Etapa 5 — Configurar Secrets e Publicar a Edge Function no Supabase

> O `project-ref` deste projeto (conforme `.env`) é **`htmfkflkslqcisvsoyvf`**.

### Opção A — Via Supabase CLI (Windows PowerShell, sem precisar de Docker)

Abra um terminal PowerShell na pasta do projeto (`c:\Projetos\acampamentoposcrisma`) e execute os 3 comandos abaixo:

```powershell
# 1. Fazer login na sua conta Supabase (abre o navegador para autorizar)
npx supabase login

# 2. Configurar os 4 secrets da Edge Function (em uma única linha no PowerShell)
npx supabase secrets set --remote=htmfkflkslqcisvsoyvf GOOGLE_CLIENT_ID="SEU_CLIENT_ID" GOOGLE_CLIENT_SECRET="SEU_CLIENT_SECRET" GOOGLE_REFRESH_TOKEN="SEU_REFRESH_TOKEN" GOOGLE_DRIVE_ROOT_FOLDER_ID="ID_DA_PASTA_RAIZ"

# 3. Publicar a Edge Function (--use-api evita precisar de Docker; --no-verify-jwt libera o stream assinado por HMAC)
npx supabase functions deploy google-drive-galeria --remote=htmfkflkslqcisvsoyvf --use-api --no-verify-jwt
```

### Opção B — Direto pelo Painel Web do Supabase (sem usar CLI)

1. **Cadastrar os Secrets:**
   - Acesse **Edge Functions → Secrets** no painel do projeto (`https://supabase.com/dashboard/project/htmfkflkslqcisvsoyvf/functions/secrets`).
   - Adicione as 4 variáveis:
     - `GOOGLE_CLIENT_ID`
     - `GOOGLE_CLIENT_SECRET`
     - `GOOGLE_REFRESH_TOKEN`
     - `GOOGLE_DRIVE_ROOT_FOLDER_ID`
2. **Publicar a função:**
   - Acesse **Edge Functions** → **Deploy a new function → Via Editor**.
   - Nome da função: **`google-drive-galeria`**.
   - Cole o conteúdo completo do arquivo `supabase/functions/google-drive-galeria/index.ts` e clique em **Deploy function**.
3. **Desativar verificação automática de JWT no gateway (equivalente ao `--no-verify-jwt`):**
   - Abra a função `google-drive-galeria` → aba **Details** (ou **Settings**).
   - Desative a opção **Verify JWT** / **Enforce JWT Verification** e salve.

> **Segurança:** Mesmo usando `--no-verify-jwt` para permitir `<img src>` e `<video src>` no navegador com URLs assinadas temporárias (HMAC-SHA256 com validade de 30 minutos), **todas as ações `POST`** (`init-upload`, `confirm-upload`, `moderate`, `moderate-batch`, `update-caption`, `toggle-privacy`, `delete`, `sign-media`) validam explicitamente o token JWT do Supabase e o perfil (`ADMIN`/`GESTOR`) dentro da própria função.

---

## Como Funciona no Dia a Dia

- **Envio por usuário comum:** arquivo sobe direto para `Pendentes` (pasta privada no Drive) com status `PENDENTE`. Não aparece para outros usuários até `ADMIN` ou `GESTOR` aprovar.
- **Envio por `ADMIN`/`GESTOR`:** já sobe direto para `Aprovados` com status `APROVADO`.
- **Aprovação:** ao clicar em **Aprovar**, a Edge Function move o arquivo no Google Drive de `Pendentes` para `Aprovados` e libera na galeria.
- **Botão "Tornar Galeria Privada":** disponível apenas para `ADMIN`/`GESTOR`. Marca `galeria_privada = true` no banco (restringindo por RLS para que cada usuário comum veja apenas os próprios envios) **e revoga a permissão pública da pasta `Aprovados` no Google Drive**, impedindo que qualquer usuário comum visualize fotos/vídeos de outros participantes (nem mesmo com links antigos do Drive). Cada usuário continua vendo apenas seus próprios arquivos via streaming assinado temporário, e `ADMIN`/`GESTOR` continuam visualizando tudo.
