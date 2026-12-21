import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { registrarAuditoria } from '../services/auditoriaService';
import {
  MAX_FOTO_BYTES,
  MAX_VIDEO_BYTES,
  inferirMimeType,
  obterSeloQualidadeMidia,
  formatarTamanhoArquivo,
  getDrivePublicThumbUrl,
  getDrivePublicImageUrl,
  getDrivePublicVideoPreviewUrl,
  getDrivePublicDownloadUrl,
  iniciarUploadMidia,
  enviarArquivoParaDrive,
  confirmarUploadMidia,
  moderarMidia,
  moderarMidiasEmLote,
  atualizarLegendaMidia,
  notificarAtualizacaoPendentesGaleria,
  alternarPrivacidadeGaleria,
  excluirMidia,
  gerarUrlsAssinadas
} from '../services/galeriaService';
import {
  Images,
  Upload,
  Lock,
  Unlock,
  Check,
  CheckCheck,
  CheckSquare,
  Square,
  Edit2,
  X,
  XCircle,
  Trash2,
  Play,
  Film,
  Image as ImageIcon,
  Clock,
  Search,
  Download,
  User,
  Calendar,
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ShieldAlert,
  Loader2,
  ExternalLink
} from 'lucide-react';

const formatarDataHoraBR = (isoStr) => {
  if (!isoStr) return '';
  try {
    return new Date(isoStr).toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return isoStr;
  }
};

export const GaleriaMidia = () => {
  const { user, userProfile, loading: authLoading } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const isAdmin = userProfile?.perfil === 'ADMIN';
  const isAdminOrGestor = isAdmin || userProfile?.perfil === 'GESTOR';

  const eventoIdParam = searchParams.get('eventoId') || '';
  const abaParam = searchParams.get('aba') || '';

  const [eventos, setEventos] = useState([]);
  const [eventoSelecionadoId, setEventoSelecionadoId] = useState(eventoIdParam);
  const [midias, setMidias] = useState([]);
  const [signedUrls, setSignedUrls] = useState({});
  const [thumbStage, setThumbStage] = useState({});
  const [lightboxImgFallback, setLightboxImgFallback] = useState(false);

  const [abaAtiva, setAbaAtiva] = useState(() => {
    if (['APROVADOS', 'PENDENTES', 'REJEITADOS', 'MEUS_ENVIOS'].includes(abaParam)) {
      return abaParam;
    }
    return 'APROVADOS';
  }); // APROVADOS | PENDENTES | REJEITADOS | MEUS_ENVIOS
  const [filtroTipo, setFiltroTipo] = useState('TODOS'); // TODOS | FOTO | VIDEO
  const [busca, setBusca] = useState('');

  const [loadingEventos, setLoadingEventos] = useState(true);
  const [loadingMidias, setLoadingMidias] = useState(false);
  const [togglingPrivacidade, setTogglingPrivacidade] = useState(false);
  const [moderandoId, setModerandoId] = useState(null);
  const [moderandoLote, setModerandoLote] = useState(false);
  const [selecionadosIds, setSelecionadosIds] = useState([]);

  // Edição inline de legenda (card e lightbox)
  const [editandoLegendaId, setEditandoLegendaId] = useState(null);
  const [textoLegendaEdit, setTextoLegendaEdit] = useState('');
  const [salvandoLegenda, setSalvandoLegenda] = useState(false);

  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Modal de Upload
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [filaUpload, setFilaUpload] = useState([]);
  const [legendaUpload, setLegendaUpload] = useState('');
  const [enviandoArquivos, setEnviandoArquivos] = useState(false);
  const [uploadErro, setUploadErro] = useState('');
  const fileInputRef = useRef(null);

  // Lightbox / Visualizador
  const [midiaSelecionada, setMidiaSelecionada] = useState(null);

  const eventoSelecionado = useMemo(
    () => eventos.find((e) => e.id === eventoSelecionadoId) || null,
    [eventos, eventoSelecionadoId]
  );

  const galeriaPrivada = Boolean(eventoSelecionado?.galeria_privada);
  const somenteMeusEnvios = galeriaPrivada && !isAdminOrGestor;
  const abaEfetiva = !isAdminOrGestor ? 'MEUS_ENVIOS' : abaAtiva;

  // Carregar lista de eventos
  const fetchEventos = useCallback(async () => {
    try {
      setLoadingEventos(true);
      setError('');
      const { data, error: evErr } = await supabase
        .from('apc_evento')
        .select('id, descricao, status, data_inicio, galeria_privada')
        .order('data_inicio', { ascending: false });

      if (evErr) throw evErr;
      const lista = data || [];
      setEventos(lista);

      if (lista.length > 0) {
        const ativo = lista.find((e) => e.status === 'ATIVO');
        setEventoSelecionadoId((prev) => {
          if (eventoIdParam && lista.some((e) => e.id === eventoIdParam)) {
            return eventoIdParam;
          }
          if (prev && lista.some((e) => e.id === prev)) {
            return prev;
          }
          return ativo ? ativo.id : lista[0].id;
        });
      }
    } catch (err) {
      console.error('Erro ao carregar eventos da galeria:', err);
      setError('Não foi possível carregar os eventos: ' + err.message);
    } finally {
      setLoadingEventos(false);
    }
  }, [eventoIdParam]);

  useEffect(() => {
    if (eventoIdParam && eventos.some((e) => e.id === eventoIdParam)) {
      setEventoSelecionadoId(eventoIdParam);
    }
  }, [eventoIdParam, eventos]);

  useEffect(() => {
    if (!abaParam) return;
    if (isAdminOrGestor && ['APROVADOS', 'PENDENTES', 'REJEITADOS'].includes(abaParam)) {
      setAbaAtiva(abaParam);
    } else if (!isAdminOrGestor) {
      setAbaAtiva('MEUS_ENVIOS');
    }
  }, [abaParam, isAdminOrGestor]);

  useEffect(() => {
    if (!authLoading && user) {
      fetchEventos();
    }
  }, [authLoading, user, fetchEventos]);

  // Carregar mídias do evento selecionado
  const fetchMidias = useCallback(async (evId, evPrivado) => {
    if (!evId) {
      setMidias([]);
      return;
    }

    try {
      setLoadingMidias(true);
      setError('');
      setThumbStage({});

      let query = supabase
        .from('apc_midia')
        .select('*')
        .eq('evento_id', evId)
        .order('created_at', { ascending: false });

      // Usuários comuns visualizam apenas seus próprios envios (aba Galeria/Aprovados é exclusiva de ADMIN/GESTOR)
      if (!isAdminOrGestor && user?.id) {
        query = query.eq('user_id', user.id);
      }

      const { data, error: mErr } = await query;

      if (mErr) throw mErr;
      const lista = data || [];
      setMidias(lista);

      // Solicita URLs assinadas (HMAC local na Edge Function, sem chamar a API do Drive)
      // para servir mídias privadas/pendentes e como fallback automático caso a miniatura pública do Drive falhe
      const todosIds = lista.map((m) => m.id);

      if (todosIds.length > 0) {
        try {
          const urls = await gerarUrlsAssinadas(todosIds);
          setSignedUrls(urls);
        } catch (signErr) {
          console.warn('Não foi possível gerar URLs assinadas para prévia:', signErr);
        }
      } else {
        setSignedUrls({});
      }
    } catch (err) {
      console.error('Erro ao carregar galeria:', err);
      if (err.message?.includes('apc_midia')) {
        setError('A tabela da galeria (apc_midia) ainda não foi criada no Supabase. Execute o script supabase_galeria_midia_migration.sql.');
      } else {
        setError('Erro ao carregar fotos e vídeos: ' + err.message);
      }
    } finally {
      setLoadingMidias(false);
    }
  }, [isAdminOrGestor, user?.id]);

  useEffect(() => {
    if (eventoSelecionado) {
      fetchMidias(eventoSelecionado.id, Boolean(eventoSelecionado.galeria_privada));
    }
  }, [eventoSelecionado, fetchMidias]);

  // Contadores por aba
  const contadores = useMemo(() => {
    const aprovados = midias.filter((m) => m.status === 'APROVADO').length;
    const pendentes = midias.filter((m) => m.status === 'PENDENTE').length;
    const rejeitados = midias.filter((m) => m.status === 'REJEITADO').length;
    const meus = midias.filter((m) => m.user_id === user?.id).length;
    return { aprovados, pendentes, rejeitados, meus };
  }, [midias, user?.id]);

  // Lista filtrada pela aba, tipo e busca
  const midiasFiltradas = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    return midias.filter((m) => {
      if (abaEfetiva === 'APROVADOS' && m.status !== 'APROVADO') return false;
      if (abaEfetiva === 'PENDENTES' && m.status !== 'PENDENTE') return false;
      if (abaEfetiva === 'REJEITADOS' && m.status !== 'REJEITADO') return false;
      if (abaEfetiva === 'MEUS_ENVIOS' && m.user_id !== user?.id) return false;

      if (filtroTipo !== 'TODOS' && m.tipo_midia !== filtroTipo) return false;

      if (termo) {
        const autor = (m.enviado_por_nome || '').toLowerCase();
        const legenda = (m.legenda || '').toLowerCase();
        const nomeArq = (m.nome_arquivo || '').toLowerCase();
        if (!autor.includes(termo) && !legenda.includes(termo) && !nomeArq.includes(termo)) {
          return false;
        }
      }
      return true;
    });
  }, [midias, abaEfetiva, filtroTipo, busca, user?.id]);

  // Helper: lista ordenada de fontes de miniatura (com fallback automático para stream assinado e frame de vídeo)
  const getThumbCandidates = useCallback(
    (m) => {
      const usarAssinada = galeriaPrivada || m.status !== 'APROVADO';
      const signed = signedUrls[m.id];
      const candidates = [];

      if (!usarAssinada) {
        candidates.push({ type: 'img', url: getDrivePublicThumbUrl(m.drive_file_id) });
      }
      if (signed?.thumbUrl) {
        candidates.push({ type: 'img', url: signed.thumbUrl });
      }
      if (signed?.mediaUrl) {
        if (m.tipo_midia === 'VIDEO') {
          candidates.push({ type: 'video', url: `${signed.mediaUrl}#t=0.5` });
        } else {
          candidates.push({ type: 'img', url: signed.mediaUrl });
        }
      }

      return candidates;
    },
    [galeriaPrivada, signedUrls]
  );

  const getVisualizacaoUrls = useCallback(
    (m) => {
      const usarAssinada = galeriaPrivada || m.status !== 'APROVADO';
      const signed = signedUrls[m.id];
      if (usarAssinada) {
        return {
          isSigned: true,
          imageUrl: signed?.mediaUrl || signed?.thumbUrl || '',
          fallbackImageUrl: signed?.thumbUrl || '',
          videoStreamUrl: signed?.mediaUrl || '',
          videoIframeUrl: '',
          downloadUrl: signed?.mediaUrl || ''
        };
      }
      return {
        isSigned: false,
        imageUrl: getDrivePublicImageUrl(m.drive_file_id),
        fallbackImageUrl: signed?.mediaUrl || signed?.thumbUrl || '',
        videoStreamUrl: signed?.mediaUrl || '',
        videoIframeUrl: getDrivePublicVideoPreviewUrl(m.drive_file_id),
        downloadUrl: getDrivePublicDownloadUrl(m.drive_file_id)
      };
    },
    [galeriaPrivada, signedUrls]
  );

  // Navegação por teclado no Lightbox
  useEffect(() => {
    if (!midiaSelecionada) return;
    const handleKeyDown = (e) => {
      if (e.target?.tagName === 'INPUT' || e.target?.tagName === 'TEXTAREA') {
        return;
      }
      if (e.key === 'Escape') {
        setMidiaSelecionada(null);
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        const idx = midiasFiltradas.findIndex((item) => item.id === midiaSelecionada.id);
        if (idx === -1 || midiasFiltradas.length <= 1) return;
        const nextIdx =
          e.key === 'ArrowRight'
            ? (idx + 1) % midiasFiltradas.length
            : (idx - 1 + midiasFiltradas.length) % midiasFiltradas.length;
        setLightboxImgFallback(false);
        setMidiaSelecionada(midiasFiltradas[nextIdx]);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [midiaSelecionada, midiasFiltradas]);

  // Limpa seleção em lote ao trocar aba ou evento
  useEffect(() => {
    setSelecionadosIds([]);
  }, [abaAtiva, eventoSelecionadoId]);

  // ============================================================================
  // Ações de ADMIN/GESTOR: Privacidade e Moderação
  // ============================================================================
  const handleTogglePrivacidade = async () => {
    if (!eventoSelecionado || !isAdmin) return;
    const novoEstado = !galeriaPrivada;
    const mensagemConfirmacao = novoEstado
      ? `Deseja tornar a galeria de "${eventoSelecionado.descricao}" PRIVADA?\n\nOs usuários comuns passarão a visualizar apenas as fotos e vídeos que eles mesmos enviaram (sem acesso aos arquivos de outros participantes nem links públicos do Drive). Administradores e Gestores continuarão visualizando tudo.`
      : `Deseja LIBERAR a galeria de "${eventoSelecionado.descricao}"?\n\nTodas as fotos e vídeos APROVADOS voltarão a ficar visíveis para os usuários logados.`;

    if (!window.confirm(mensagemConfirmacao)) return;

    try {
      setTogglingPrivacidade(true);
      setError('');
      setSuccess('');

      await alternarPrivacidadeGaleria(eventoSelecionado.id, novoEstado);

      setEventos((prev) =>
        prev.map((ev) =>
          ev.id === eventoSelecionado.id ? { ...ev, galeria_privada: novoEstado } : ev
        )
      );

      registrarAuditoria({
        acao: novoEstado ? 'GALERIA_TORNAR_PRIVADA' : 'GALERIA_LIBERAR_PUBLICA',
        categoria: 'ADMIN',
        nivel: 'INFO',
        descricao: `Galeria do evento "${eventoSelecionado.descricao}" alterada para ${novoEstado ? 'PRIVADA' : 'ABERTA'}`,
        detalhes: { evento_id: eventoSelecionado.id, galeria_privada: novoEstado }
      });

      setSuccess(
        novoEstado
          ? 'Galeria definida como PRIVADA! Usuários comuns veem apenas os próprios envios; Admin e Gestor veem tudo.'
          : 'Galeria liberada! Os itens aprovados estão visíveis novamente para os usuários.'
      );
      setTimeout(() => setSuccess(''), 5000);
    } catch (err) {
      setError('Erro ao alterar privacidade da galeria: ' + err.message);
    } finally {
      setTogglingPrivacidade(false);
    }
  };

  const handleModerar = async (midia, decisao) => {
    if (!isAdminOrGestor) return;
    try {
      setModerandoId(midia.id);
      setError('');
      const { midia: atualizada } = await moderarMidia(midia.id, decisao);

      setMidias((prev) => prev.map((item) => (item.id === midia.id ? atualizada : item)));
      if (midiaSelecionada?.id === midia.id) {
        setMidiaSelecionada(atualizada);
      }
      setSelecionadosIds((prev) => prev.filter((id) => id !== midia.id));
      notificarAtualizacaoPendentesGaleria();

      // Garante URL assinada se o item passou a ser privado/pendente/rejeitado
      if ((galeriaPrivada || decisao !== 'APROVADO') && !signedUrls[atualizada.id]) {
        try {
          const urls = await gerarUrlsAssinadas([atualizada.id]);
          if (urls[atualizada.id]) {
            setSignedUrls((prev) => ({ ...prev, ...urls }));
          }
        } catch (signErr) {
          console.warn('Não foi possível gerar URL assinada após moderação:', signErr);
        }
      }
      setThumbStage((prev) => {
        if (!prev[midia.id]) return prev;
        const next = { ...prev };
        delete next[midia.id];
        return next;
      });

      registrarAuditoria({
        acao: `GALERIA_MIDIA_${decisao}`,
        categoria: 'ADMIN',
        nivel: 'INFO',
        descricao: `Mídia "${midia.nome_arquivo}" marcada como ${decisao}`,
        detalhes: { midia_id: midia.id, evento_id: midia.evento_id, enviado_por: midia.enviado_por_nome }
      });

      setSuccess(
        decisao === 'APROVADO'
          ? 'Arquivo aprovado e publicado na galeria!'
          : decisao === 'REJEITADO'
            ? 'Arquivo rejeitado e mantido oculto dos usuários.'
            : 'Arquivo retornado para a fila de pendentes.'
      );
      setTimeout(() => setSuccess(''), 3500);
    } catch (err) {
      setError('Erro ao moderar arquivo: ' + err.message);
    } finally {
      setModerandoId(null);
    }
  };

  const toggleSelecionarMidia = (midiaId) => {
    setSelecionadosIds((prev) =>
      prev.includes(midiaId) ? prev.filter((id) => id !== midiaId) : [...prev, midiaId]
    );
  };

  const handleToggleSelecionarTodos = () => {
    const idsVisiveis = midiasFiltradas.map((m) => m.id);
    const todosSelecionados = idsVisiveis.length > 0 && idsVisiveis.every((id) => selecionadosIds.includes(id));
    if (todosSelecionados) {
      setSelecionadosIds([]);
    } else {
      setSelecionadosIds(idsVisiveis);
    }
  };

  const handleModerarLote = async (idsAlvo, decisao) => {
    if (!isAdminOrGestor || !idsAlvo || idsAlvo.length === 0 || moderandoLote) return;

    const acaoTexto =
      decisao === 'APROVADO'
        ? 'APROVAR e publicar'
        : decisao === 'REJEITADO'
          ? 'REJEITAR / OCULTAR'
          : 'retornar para PENDENTE';

    if (!window.confirm(`Deseja ${acaoTexto} ${idsAlvo.length} arquivo(s) selecionado(s)?`)) {
      return;
    }

    try {
      setModerandoLote(true);
      setError('');
      setSuccess('');

      const { updated, failed } = await moderarMidiasEmLote(idsAlvo, decisao);

      if (updated.length > 0) {
        const updatedMap = new Map(updated.map((item) => [item.id, item]));
        setMidias((prev) => prev.map((item) => updatedMap.get(item.id) || item));

        if (midiaSelecionada && updatedMap.has(midiaSelecionada.id)) {
          setMidiaSelecionada(updatedMap.get(midiaSelecionada.id));
        }

        // Garante URLs assinadas caso tenham passado para REJEITADO/PENDENTE
        if (galeriaPrivada || decisao !== 'APROVADO') {
          const precisamAssinatura = updated
            .filter((item) => !signedUrls[item.id])
            .map((item) => item.id);
          if (precisamAssinatura.length > 0) {
            try {
              const urls = await gerarUrlsAssinadas(precisamAssinatura);
              setSignedUrls((prev) => ({ ...prev, ...urls }));
            } catch (signErr) {
              console.warn('Não foi possível gerar URLs assinadas após moderação em lote:', signErr);
            }
          }
        }

        registrarAuditoria({
          acao: `GALERIA_MIDIA_LOTE_${decisao}`,
          categoria: 'ADMIN',
          nivel: 'INFO',
          descricao: `${updated.length} arquivo(s) marcados como ${decisao} em lote no evento "${eventoSelecionado?.descricao || ''}"`,
          detalhes: { evento_id: eventoSelecionado?.id, quantidade: updated.length, falhas: failed.length }
        });

        notificarAtualizacaoPendentesGaleria();
      }

      setSelecionadosIds([]);

      if (failed.length > 0) {
        setError(
          `${updated.length} arquivo(s) atualizado(s), mas ${failed.length} falharam: ${failed
            .slice(0, 3)
            .map((f) => f.nome_arquivo)
            .join(', ')}`
        );
      } else if (updated.length > 0) {
        setSuccess(
          decisao === 'APROVADO'
            ? `${updated.length} arquivo(s) aprovado(s) e publicado(s) na galeria!`
            : `${updated.length} arquivo(s) atualizado(s) com sucesso.`
        );
        setTimeout(() => setSuccess(''), 4500);
      }
    } catch (err) {
      setError('Erro na moderação em lote: ' + err.message);
    } finally {
      setModerandoLote(false);
    }
  };

  const handleIniciarEdicaoLegenda = (midia) => {
    setEditandoLegendaId(midia.id);
    setTextoLegendaEdit(midia.legenda || '');
  };

  const handleCancelarEdicaoLegenda = () => {
    setEditandoLegendaId(null);
    setTextoLegendaEdit('');
  };

  const handleSalvarLegenda = async (midia) => {
    if (salvandoLegenda) return;
    try {
      setSalvandoLegenda(true);
      setError('');

      const { midia: atualizada } = await atualizarLegendaMidia(midia.id, textoLegendaEdit, {
        isAdminOrGestor
      });

      setMidias((prev) => prev.map((item) => (item.id === midia.id ? atualizada : item)));
      if (midiaSelecionada?.id === midia.id) {
        setMidiaSelecionada(atualizada);
      }

      registrarAuditoria({
        acao: 'GALERIA_EDITAR_LEGENDA',
        categoria: isAdminOrGestor ? 'ADMIN' : 'SISTEMA',
        nivel: 'INFO',
        descricao: `Legenda atualizada na mídia "${midia.nome_arquivo}"`,
        detalhes: { midia_id: midia.id, evento_id: midia.evento_id }
      });

      setEditandoLegendaId(null);
      setTextoLegendaEdit('');
      setSuccess('Legenda atualizada com sucesso!');
      setTimeout(() => setSuccess(''), 3000);
    } catch (err) {
      setError('Erro ao atualizar legenda: ' + err.message);
    } finally {
      setSalvandoLegenda(false);
    }
  };

  const handleExcluir = async (midia) => {
    const confirmMsg = `Deseja excluir "${midia.nome_arquivo}"?\n\nO arquivo também será enviado para a lixeira do Google Drive.`;
    if (!window.confirm(confirmMsg)) return;

    try {
      setModerandoId(midia.id);
      setError('');
      await excluirMidia(midia.id);

      setMidias((prev) => prev.filter((item) => item.id !== midia.id));
      setSelecionadosIds((prev) => prev.filter((id) => id !== midia.id));
      if (midiaSelecionada?.id === midia.id) {
        setMidiaSelecionada(null);
      }
      notificarAtualizacaoPendentesGaleria();

      registrarAuditoria({
        acao: 'GALERIA_MIDIA_EXCLUIDA',
        categoria: isAdminOrGestor ? 'ADMIN' : 'SISTEMA',
        nivel: 'WARNING',
        descricao: `Mídia "${midia.nome_arquivo}" excluída da galeria`,
        detalhes: { midia_id: midia.id, evento_id: midia.evento_id, enviado_por: midia.enviado_por_nome }
      });

      setSuccess('Arquivo excluído com sucesso.');
      setTimeout(() => setSuccess(''), 3500);
    } catch (err) {
      setError('Erro ao excluir arquivo: ' + err.message);
    } finally {
      setModerandoId(null);
    }
  };

  // ============================================================================
  // Upload de Fotos e Vídeos
  // ============================================================================
  const handleSelecionarArquivos = (fileList) => {
    setUploadErro('');
    const novos = [];
    const erros = [];

    Array.from(fileList || []).forEach((file) => {
      const mimeType = inferirMimeType(file);
      const isImage = mimeType.startsWith('image/');
      const isVideo = mimeType.startsWith('video/');
      if (!isImage && !isVideo) {
        erros.push(`${file.name}: formato não suportado (envie apenas fotos ou vídeos).`);
        return;
      }
      const limite = isVideo ? MAX_VIDEO_BYTES : MAX_FOTO_BYTES;
      if (file.size > limite) {
        const limiteMb = Math.round(limite / (1024 * 1024));
        erros.push(`${file.name}: excede o limite de ${limiteMb} MB.`);
        return;
      }
      novos.push({
        localId: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        file,
        mimeType,
        tipo: isVideo ? 'VIDEO' : 'FOTO',
        progress: 0,
        status: 'PRONTO', // PRONTO | ENVIANDO | CONCLUIDO | ERRO
        erroMsg: ''
      });
    });

    if (erros.length > 0) {
      setUploadErro(erros.join('\n'));
    }
    if (novos.length > 0) {
      setFilaUpload((prev) => [...prev, ...novos]);
    }
  };

  const handleRemoverDaFila = (localId) => {
    setFilaUpload((prev) => prev.filter((item) => item.localId !== localId));
  };

  const handleIniciarEnvios = async () => {
    if (!eventoSelecionado || filaUpload.length === 0 || enviandoArquivos) return;

    setEnviandoArquivos(true);
    setUploadErro('');
    let sucessos = 0;

    for (const item of filaUpload) {
      if (item.status === 'CONCLUIDO') continue;

      setFilaUpload((prev) =>
        prev.map((f) => (f.localId === item.localId ? { ...f, status: 'ENVIANDO', progress: 2, erroMsg: '' } : f))
      );

      try {
        // 1. Inicia sessão Resumable Upload no Google Drive via Edge Function
        const { uploadUrl } = await iniciarUploadMidia({
          eventoId: eventoSelecionado.id,
          nomeArquivo: item.file.name,
          mimeType: item.mimeType,
          tamanhoBytes: item.file.size
        });

        // 2. Faz upload direto do navegador para o Google Drive com progresso real
        const driveFile = await enviarArquivoParaDrive(
          uploadUrl,
          item.file,
          (percent) => {
            setFilaUpload((prev) =>
              prev.map((f) => (f.localId === item.localId ? { ...f, progress: Math.max(5, Math.min(95, percent)) } : f))
            );
          },
          item.mimeType
        );

        // 3. Confirma e registra quem compartilhou no banco de dados
        await confirmarUploadMidia({
          eventoId: eventoSelecionado.id,
          driveFileId: driveFile.id,
          nomeArquivo: item.file.name,
          mimeType: item.mimeType,
          tamanhoBytes: item.file.size,
          legenda: legendaUpload
        });

        sucessos++;
        setFilaUpload((prev) =>
          prev.map((f) => (f.localId === item.localId ? { ...f, status: 'CONCLUIDO', progress: 100 } : f))
        );
      } catch (err) {
        console.error(`Erro no upload de ${item.file.name}:`, err);
        setFilaUpload((prev) =>
          prev.map((f) =>
            f.localId === item.localId
              ? { ...f, status: 'ERRO', erroMsg: err.message || 'Falha no envio.' }
              : f
          )
        );
      }
    }

    setEnviandoArquivos(false);

    if (sucessos > 0) {
      registrarAuditoria({
        acao: 'GALERIA_UPLOAD_MIDIA',
        categoria: 'SISTEMA',
        nivel: 'INFO',
        descricao: `${sucessos} arquivo(s) enviado(s) para a galeria do evento "${eventoSelecionado.descricao}"`,
        detalhes: { evento_id: eventoSelecionado.id, quantidade: sucessos }
      });

      await fetchMidias(eventoSelecionado.id, Boolean(eventoSelecionado.galeria_privada));
      notificarAtualizacaoPendentesGaleria();

      setSuccess(
        isAdminOrGestor
          ? `${sucessos} arquivo(s) enviado(s) e publicado(s) na galeria!`
          : `${sucessos} arquivo(s) enviado(s) com sucesso! Eles ficarão visíveis na galeria assim que forem aprovados pela coordenação.`
      );
      setTimeout(() => setSuccess(''), 6000);
    }
  };

  const handleFecharUploadModal = () => {
    if (enviandoArquivos) return;
    setUploadModalOpen(false);
    setFilaUpload([]);
    setLegendaUpload('');
    setUploadErro('');
  };

  const renderStatusBadge = (status) => {
    if (status === 'APROVADO') {
      return (
        <span style={{ fontSize: '0.7rem', fontWeight: 700, padding: '0.15rem 0.5rem', borderRadius: '999px', background: '#dcfce7', color: '#166534' }}>
          Aprovado
        </span>
      );
    }
    if (status === 'REJEITADO') {
      return (
        <span style={{ fontSize: '0.7rem', fontWeight: 700, padding: '0.15rem 0.5rem', borderRadius: '999px', background: '#fee2e2', color: '#991b1b' }}>
          Rejeitado
        </span>
      );
    }
    return (
      <span style={{ fontSize: '0.7rem', fontWeight: 700, padding: '0.15rem 0.5rem', borderRadius: '999px', background: '#fef3c7', color: '#92400e', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}>
        <Clock size={11} /> Aguardando
      </span>
    );
  };

  if (authLoading || loadingEventos) {
    return (
      <div className="main-content" style={{ textAlign: 'center', padding: '3rem' }}>
        <Loader2 size={32} className="spin" color="var(--accent-primary)" />
        <p style={{ marginTop: '0.75rem', color: 'var(--text-secondary)' }}>Carregando galeria...</p>
      </div>
    );
  }

  const lightboxUrls = midiaSelecionada ? getVisualizacaoUrls(midiaSelecionada) : null;

  return (
    <div className="main-content">
      {/* Cabeçalho Principal */}
      <div className="glass-panel" style={{ padding: '1.5rem', marginBottom: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <div
              style={{
                width: '44px',
                height: '44px',
                borderRadius: '12px',
                background: 'linear-gradient(135deg, #2563eb, #7c3aed)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#ffffff',
                boxShadow: '0 4px 12px rgba(37, 99, 235, 0.25)'
              }}
            >
              <Images size={24} />
            </div>
            <div>
              <h1 style={{ margin: 0, fontSize: '1.6rem', fontWeight: 800 }}>
                Galeria de Fotos e Vídeos
              </h1>
              <p style={{ margin: 0, fontSize: '0.875rem', color: 'var(--text-secondary)' }}>
                Compartilhe as fotos e os vídeos que você gravou para serem selecionados e inseridos no filme do Acampamento.
              </p>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
            {isAdmin && eventoSelecionado && (
              <button
                type="button"
                onClick={handleTogglePrivacidade}
                disabled={togglingPrivacidade}
                className="btn btn-secondary"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.45rem',
                  padding: '0.6rem 1rem',
                  fontWeight: 600,
                  borderColor: galeriaPrivada ? '#dc2626' : '#16a34a',
                  background: galeriaPrivada ? 'rgba(239, 68, 68, 0.1)' : 'rgba(16, 185, 129, 0.1)',
                  color: galeriaPrivada ? '#b91c1c' : '#15803d'
                }}
                title={galeriaPrivada ? 'Clique para liberar a galeria aos usuários' : 'Clique para tornar a galeria privada (somente Admin)'}
              >
                {galeriaPrivada ? <Lock size={17} /> : <Unlock size={17} />}
                <span>
                  {togglingPrivacidade
                    ? 'Atualizando...'
                    : galeriaPrivada
                      ? 'Galeria PRIVADA (Liberar)'
                      : 'Tornar Galeria Privada'}
                </span>
              </button>
            )}

            {eventoSelecionado && (
              <button
                type="button"
                onClick={() => setUploadModalOpen(true)}
                className="btn btn-primary"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.5rem',
                  padding: '0.65rem 1.15rem',
                  fontWeight: 600
                }}
              >
                <Upload size={18} />
                <span>Enviar Fotos / Vídeos</span>
              </button>
            )}
          </div>
        </div>

        {/* Seletor de Evento e Status de Privacidade */}
        {eventos.length > 0 && (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.75rem', paddingTop: '0.75rem', borderTop: '1px solid var(--border-color, #e2e8f0)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap', flex: '1', minWidth: '240px' }}>
              <label htmlFor="select-evento-galeria" style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
                Evento:
              </label>
              <select
                id="select-evento-galeria"
                className="form-input"
                style={{ maxWidth: '340px', padding: '0.45rem 0.75rem', fontSize: '0.9rem' }}
                value={eventoSelecionadoId}
                onChange={(e) => {
                  const novoId = e.target.value;
                  setEventoSelecionadoId(novoId);
                  setAbaAtiva('APROVADOS');
                  setMidiaSelecionada(null);
                  setSearchParams(novoId ? { eventoId: novoId } : {}, { replace: true });
                }}
              >
                {eventos.map((ev) => (
                  <option key={ev.id} value={ev.id}>
                    {ev.descricao} {ev.galeria_privada ? '🔒 (Privada)' : ''}
                  </option>
                ))}
              </select>
            </div>

            {isAdminOrGestor && eventoSelecionado && (
              <div
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.45rem',
                  fontSize: '0.8rem',
                  fontWeight: 600,
                  padding: '0.35rem 0.75rem',
                  borderRadius: '999px',
                  background: galeriaPrivada ? '#fee2e2' : '#dcfce7',
                  color: galeriaPrivada ? '#991b1b' : '#166534'
                }}
              >
                {galeriaPrivada ? <Lock size={14} /> : <Unlock size={14} />}
                <span>
                  {galeriaPrivada
                    ? 'Modo Privado: usuários veem só os próprios envios • Admin/Gestor vê tudo'
                    : 'Galeria Aberta: itens aprovados visíveis aos usuários'}
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Mensagens de feedback */}
      {error && (
        <div className="alert alert-error" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '1rem' }}>
          <AlertCircle size={18} style={{ flexShrink: 0 }} />
          <span>{error}</span>
        </div>
      )}
      {success && (
        <div className="alert alert-success" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '1rem' }}>
          <CheckCircle2 size={18} style={{ flexShrink: 0 }} />
          <span>{success}</span>
        </div>
      )}

      {eventos.length === 0 ? (
        <div className="glass-panel" style={{ padding: '3rem 1.5rem', textAlign: 'center' }}>
          <Images size={40} color="#94a3b8" style={{ marginBottom: '0.75rem' }} />
          <h3 style={{ marginBottom: '0.5rem' }}>Nenhum evento cadastrado</h3>
          <p style={{ color: 'var(--text-secondary)', margin: 0 }}>
            Quando houver um evento cadastrado, as fotos e vídeos aparecerão aqui.
          </p>
        </div>
      ) : (
        <>
          {/* Aviso informativo para usuários comuns quando a galeria está PRIVADA */}
          {somenteMeusEnvios && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.7rem',
                padding: '0.85rem 1.1rem',
                marginBottom: '1rem',
                borderRadius: '12px',
                background: 'rgba(239, 68, 68, 0.08)',
                border: '1px solid rgba(239, 68, 68, 0.28)',
                color: '#991b1b',
                fontSize: '0.875rem'
              }}
            >
              <Lock size={18} style={{ flexShrink: 0 }} />
              <span>
                <strong>Galeria Privada:</strong> a visualização coletiva de <strong>{eventoSelecionado?.descricao}</strong> está restrita à coordenação. Aqui você visualiza e gerencia apenas os arquivos que <strong>você enviou</strong>.
              </span>
            </div>
          )}

          {/* Abas e Barra de Filtros */}
          <div className="glass-panel" style={{ padding: '1rem', marginBottom: '1.25rem', display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
            {/* Abas */}
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', borderBottom: '1px solid var(--border-color, #e2e8f0)', paddingBottom: '0.75rem' }}>
              {isAdminOrGestor && (
                <button
                  type="button"
                  onClick={() => setAbaAtiva('APROVADOS')}
                  className={abaEfetiva === 'APROVADOS' ? 'btn btn-primary' : 'btn btn-secondary'}
                  style={{ padding: '0.45rem 0.9rem', fontSize: '0.85rem', display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}
                >
                  <Images size={15} />
                  <span>Aprovados ({contadores.aprovados})</span>
                </button>
              )}

              {isAdminOrGestor ? (
                <>
                  <button
                    type="button"
                    onClick={() => setAbaAtiva('PENDENTES')}
                    className={abaEfetiva === 'PENDENTES' ? 'btn btn-primary' : 'btn btn-secondary'}
                    style={{
                      padding: '0.45rem 0.9rem',
                      fontSize: '0.85rem',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '0.4rem'
                    }}
                  >
                    <Clock size={15} />
                    <span>Aguardando</span>
                    {contadores.pendentes > 0 && (
                      <span
                        style={{
                          background: abaEfetiva === 'PENDENTES' ? '#ffffff' : '#ea580c',
                          color: abaEfetiva === 'PENDENTES' ? '#ea580c' : '#ffffff',
                          fontSize: '0.72rem',
                          fontWeight: 800,
                          padding: '0.05rem 0.45rem',
                          borderRadius: '999px'
                        }}
                      >
                        {contadores.pendentes}
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => setAbaAtiva('REJEITADOS')}
                    className={abaEfetiva === 'REJEITADOS' ? 'btn btn-primary' : 'btn btn-secondary'}
                    style={{ padding: '0.45rem 0.9rem', fontSize: '0.85rem', display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}
                  >
                    <XCircle size={15} />
                    <span>Rejeitados ({contadores.rejeitados})</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setAbaAtiva('MEUS_ENVIOS')}
                  className={abaEfetiva === 'MEUS_ENVIOS' ? 'btn btn-primary' : 'btn btn-secondary'}
                  style={{ padding: '0.45rem 0.9rem', fontSize: '0.85rem', display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}
                >
                  <User size={15} />
                  <span>Meus Envios ({contadores.meus})</span>
                </button>
              )}
            </div>

            {/* Busca e Filtro por Tipo */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.75rem', alignItems: 'center' }}>
              <div style={{ position: 'relative' }}>
                <Search
                  size={17}
                  style={{ position: 'absolute', left: '0.85rem', top: '50%', transform: 'translateY(-50%)', color: '#94a3b8' }}
                />
                <input
                  type="text"
                  className="form-input"
                  placeholder="Buscar por quem compartilhou ou legenda..."
                  value={busca}
                  onChange={(e) => setBusca(e.target.value)}
                  style={{ paddingLeft: '2.4rem' }}
                />
              </div>

              <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                {[
                  { id: 'TODOS', label: 'Todos' },
                  { id: 'FOTO', label: 'Fotos', icon: ImageIcon },
                  { id: 'VIDEO', label: 'Vídeos', icon: Film }
                ].map((opt) => {
                  const Icon = opt.icon;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setFiltroTipo(opt.id)}
                      className={filtroTipo === opt.id ? 'btn btn-primary' : 'btn btn-secondary'}
                      style={{ padding: '0.45rem 0.85rem', fontSize: '0.82rem', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
                    >
                      {Icon && <Icon size={14} />}
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Aviso informativo na aba de pendentes */}
          {isAdminOrGestor && abaAtiva === 'PENDENTES' && contadores.pendentes > 0 && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '0.75rem',
                padding: '0.75rem 1rem',
                marginBottom: '1rem',
                borderRadius: '10px',
                background: 'rgba(245, 158, 11, 0.1)',
                border: '1px solid rgba(245, 158, 11, 0.35)',
                color: '#92400e',
                fontSize: '0.875rem'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flex: '1 1 260px' }}>
                <ShieldAlert size={18} style={{ flexShrink: 0 }} />
                <span>
                  Estes arquivos ainda estão ocultos para os participantes. Revise os itens e aprove individualmente ou em lote.
                </span>
              </div>
              <button
                type="button"
                disabled={moderandoLote || midiasFiltradas.length === 0}
                onClick={() => handleModerarLote(midiasFiltradas.map((m) => m.id), 'APROVADO')}
                className="btn btn-primary"
                style={{
                  padding: '0.45rem 0.9rem',
                  fontSize: '0.82rem',
                  background: '#16a34a',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.4rem'
                }}
              >
                {moderandoLote ? <Loader2 size={15} className="spin" /> : <CheckCheck size={16} />}
                <span>Aprovar todos ({midiasFiltradas.length})</span>
              </button>
            </div>
          )}

          {/* Barra de Seleção e Ações em Lote (ADMIN/GESTOR) */}
          {isAdminOrGestor && midiasFiltradas.length > 0 && (
            <div
              className="glass-panel"
              style={{
                padding: '0.65rem 1rem',
                marginBottom: '1rem',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '0.65rem',
                borderRadius: '12px'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={handleToggleSelecionarTodos}
                  disabled={moderandoLote}
                  className="btn btn-secondary"
                  style={{ padding: '0.38rem 0.75rem', fontSize: '0.8rem', display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}
                >
                  {midiasFiltradas.every((m) => selecionadosIds.includes(m.id)) ? (
                    <CheckSquare size={15} color="var(--accent-primary)" />
                  ) : (
                    <Square size={15} />
                  )}
                  <span>
                    {midiasFiltradas.every((m) => selecionadosIds.includes(m.id))
                      ? 'Desmarcar todos'
                      : `Selecionar todos (${midiasFiltradas.length})`}
                  </span>
                </button>

                {selecionadosIds.length > 0 && (
                  <span style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--accent-primary)' }}>
                    {selecionadosIds.length} selecionado(s)
                  </span>
                )}
              </div>

              {selecionadosIds.length > 0 && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                  {abaAtiva !== 'APROVADOS' && (
                    <button
                      type="button"
                      disabled={moderandoLote}
                      onClick={() => handleModerarLote(selecionadosIds, 'APROVADO')}
                      className="btn btn-primary"
                      style={{
                        padding: '0.4rem 0.85rem',
                        fontSize: '0.8rem',
                        background: '#16a34a',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.35rem'
                      }}
                    >
                      {moderandoLote ? <Loader2 size={14} className="spin" /> : <CheckCheck size={15} />}
                      <span>Aprovar selecionados ({selecionadosIds.length})</span>
                    </button>
                  )}

                  {abaAtiva !== 'REJEITADOS' && (
                    <button
                      type="button"
                      disabled={moderandoLote}
                      onClick={() => handleModerarLote(selecionadosIds, 'REJEITADO')}
                      className="btn btn-secondary"
                      style={{
                        padding: '0.4rem 0.85rem',
                        fontSize: '0.8rem',
                        color: '#b45309',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.35rem'
                      }}
                    >
                      <XCircle size={15} />
                      <span>{abaAtiva === 'APROVADOS' ? 'Ocultar' : 'Rejeitar'} selecionados ({selecionadosIds.length})</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Grade de Mídias */}
          {loadingMidias ? (
            <div className="glass-panel" style={{ padding: '3rem', textAlign: 'center' }}>
              <Loader2 size={32} className="spin" color="var(--accent-primary)" />
              <p style={{ marginTop: '0.75rem', color: 'var(--text-secondary)' }}>Carregando fotos e vídeos...</p>
            </div>
          ) : midiasFiltradas.length === 0 ? (
            <div className="glass-panel" style={{ padding: '3rem 1.5rem', textAlign: 'center' }}>
              <Images size={38} color="#94a3b8" style={{ marginBottom: '0.75rem' }} />
              <h3 style={{ fontSize: '1.15rem', fontWeight: 700, marginBottom: '0.4rem' }}>
                {abaEfetiva === 'PENDENTES'
                  ? 'Nenhum arquivo aguardando aprovação'
                  : abaEfetiva === 'REJEITADOS'
                    ? 'Nenhum arquivo rejeitado'
                    : abaEfetiva === 'MEUS_ENVIOS'
                      ? 'Você ainda não enviou arquivos neste evento'
                      : 'Nenhuma foto ou vídeo publicado ainda'}
              </h3>
              <p style={{ color: 'var(--text-secondary)', margin: '0 auto 1.25rem auto', maxWidth: '420px', fontSize: '0.9rem' }}>
                {abaEfetiva === 'APROVADOS'
                  ? 'Seja o primeiro a compartilhar um momento especial do acampamento!'
                  : abaEfetiva === 'MEUS_ENVIOS'
                    ? 'Envie suas fotos e vídeos para guardar e compartilhar com a coordenação.'
                    : 'Use o botão acima para enviar novas fotos ou vídeos.'}
              </p>
              {(abaEfetiva === 'APROVADOS' || abaEfetiva === 'MEUS_ENVIOS') && (
                <button
                  type="button"
                  onClick={() => setUploadModalOpen(true)}
                  className="btn btn-primary"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem' }}
                >
                  <Upload size={17} />
                  <span>Enviar Foto / Vídeo</span>
                </button>
              )}
            </div>
          ) : (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))',
                gap: '1rem'
              }}
            >
              {midiasFiltradas.map((m) => {
                const thumbCandidates = getThumbCandidates(m);
                const currentThumbStage = thumbStage[m.id] || 0;
                const activeThumb = thumbCandidates[currentThumbStage] || null;
                const isVideo = m.tipo_midia === 'VIDEO';
                const busy = moderandoId === m.id || moderandoLote;
                const podeExcluir = isAdminOrGestor || (m.user_id === user?.id && m.status === 'PENDENTE');
                const podeEditarLegenda = isAdminOrGestor || (m.user_id === user?.id && m.status === 'PENDENTE');
                const estaSelecionado = selecionadosIds.includes(m.id);
                const estaEditandoLegenda = editandoLegendaId === m.id && !midiaSelecionada;
                const seloQualidade = isAdminOrGestor ? obterSeloQualidadeMidia(m) : null;

                return (
                  <div
                    key={m.id}
                    className="glass-panel"
                    style={{
                      overflow: 'hidden',
                      display: 'flex',
                      flexDirection: 'column',
                      borderRadius: '14px',
                      padding: 0,
                      outline: estaSelecionado ? '2.5px solid var(--accent-primary)' : 'none',
                      boxShadow: estaSelecionado ? '0 0 0 4px rgba(59, 130, 246, 0.18)' : undefined
                    }}
                  >
                    {/* Área da Miniatura */}
                    <div
                      onClick={() => {
                        setLightboxImgFallback(false);
                        setMidiaSelecionada(m);
                      }}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setLightboxImgFallback(false);
                          setMidiaSelecionada(m);
                        }
                      }}
                      style={{
                        position: 'relative',
                        width: '100%',
                        aspectRatio: '16 / 10',
                        background: '#0f172a',
                        cursor: 'pointer',
                        overflow: 'hidden',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center'
                      }}
                    >
                      {activeThumb ? (
                        activeThumb.type === 'video' ? (
                          <video
                            key={activeThumb.url}
                            src={activeThumb.url}
                            preload="metadata"
                            muted
                            playsInline
                            style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block', pointerEvents: 'none' }}
                            onError={() => {
                              setThumbStage((prev) => ({ ...prev, [m.id]: currentThumbStage + 1 }));
                            }}
                          />
                        ) : (
                          <img
                            key={activeThumb.url}
                            src={activeThumb.url}
                            alt={m.legenda || m.nome_arquivo}
                            loading="lazy"
                            referrerPolicy="no-referrer"
                            style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                            onError={() => {
                              setThumbStage((prev) => ({ ...prev, [m.id]: currentThumbStage + 1 }));
                            }}
                          />
                        )
                      ) : (
                        <div style={{ color: '#94a3b8', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.35rem', fontSize: '0.78rem' }}>
                          {isVideo ? <Film size={32} /> : <ImageIcon size={32} />}
                          <span>Clique para abrir</span>
                        </div>
                      )}

                      {/* Ícone de Play central para vídeos */}
                      {isVideo && (
                        <div
                          style={{
                            position: 'absolute',
                            inset: 0,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            background: 'rgba(15, 23, 42, 0.25)'
                          }}
                        >
                          <div
                            style={{
                              width: '48px',
                              height: '48px',
                              borderRadius: '50%',
                              background: 'rgba(15, 23, 42, 0.75)',
                              color: '#ffffff',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              boxShadow: '0 4px 14px rgba(0,0,0,0.35)'
                            }}
                          >
                            <Play size={22} fill="#ffffff" />
                          </div>
                        </div>
                      )}

                      {/* Badge Tipo (Foto/Vídeo) */}
                      <span
                        style={{
                          position: 'absolute',
                          top: '0.55rem',
                          left: '0.55rem',
                          fontSize: '0.68rem',
                          fontWeight: 700,
                          padding: '0.18rem 0.5rem',
                          borderRadius: '6px',
                          background: isVideo ? 'rgba(124, 58, 237, 0.9)' : 'rgba(37, 99, 235, 0.88)',
                          color: '#ffffff',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '0.25rem'
                        }}
                      >
                        {isVideo ? <Film size={11} /> : <ImageIcon size={11} />}
                        {isVideo ? 'VÍDEO' : 'FOTO'}
                      </span>

                      {/* Checkbox de seleção em lote (ADMIN/GESTOR) */}
                      {isAdminOrGestor && (
                        <button
                          type="button"
                          aria-label={estaSelecionado ? 'Desmarcar arquivo' : 'Selecionar arquivo'}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleSelecionarMidia(m.id);
                          }}
                          style={{
                            position: 'absolute',
                            top: '0.5rem',
                            right: '0.5rem',
                            width: '28px',
                            height: '28px',
                            borderRadius: '7px',
                            border: estaSelecionado ? '2px solid #ffffff' : '2px solid rgba(255,255,255,0.85)',
                            background: estaSelecionado ? '#2563eb' : 'rgba(15, 23, 42, 0.55)',
                            color: '#ffffff',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            cursor: 'pointer',
                            zIndex: 2
                          }}
                        >
                          {estaSelecionado && <Check size={16} strokeWidth={3} />}
                        </button>
                      )}

                      {seloQualidade && (
                        <span
                          title={seloQualidade.tooltip}
                          style={{
                            position: 'absolute',
                            bottom: '0.5rem',
                            left: '0.5rem',
                            fontSize: '0.66rem',
                            fontWeight: 600,
                            padding: '0.12rem 0.45rem',
                            borderRadius: '5px',
                            background:
                              seloQualidade.tipo === 'WHATSAPP'
                                ? 'rgba(21, 128, 61, 0.84)'
                                : 'rgba(180, 83, 9, 0.84)',
                            color:
                              seloQualidade.tipo === 'WHATSAPP'
                                ? '#dcfce7'
                                : '#fef3c7',
                            letterSpacing: '0.01em'
                          }}
                        >
                          {seloQualidade.label}
                        </span>
                      )}

                      <span
                        style={{
                          position: 'absolute',
                          bottom: '0.5rem',
                          right: '0.5rem',
                          fontSize: '0.68rem',
                          padding: '0.12rem 0.45rem',
                          borderRadius: '5px',
                          background: 'rgba(15, 23, 42, 0.72)',
                          color: '#e2e8f0'
                        }}
                      >
                        {formatarTamanhoArquivo(m.tamanho_bytes)}
                      </span>
                    </div>

                    {/* Metadados e Quem Compartilhou */}
                    <div style={{ padding: '0.85rem', display: 'flex', flexDirection: 'column', gap: '0.45rem', flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.4rem', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--text-primary)', display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
                          <User size={13} color="var(--accent-primary)" />
                          <span>{m.enviado_por_nome}</span>
                        </span>
                        {(isAdminOrGestor || (abaEfetiva === 'MEUS_ENVIOS' && m.status !== 'REJEITADO')) &&
                          renderStatusBadge(m.status)}
                      </div>

                      {estaEditandoLegenda ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                          <input
                            type="text"
                            className="form-input"
                            style={{ padding: '0.38rem 0.6rem', fontSize: '0.8rem' }}
                            placeholder="Digite uma legenda..."
                            value={textoLegendaEdit}
                            onChange={(e) => setTextoLegendaEdit(e.target.value)}
                            maxLength={300}
                            autoFocus
                            disabled={salvandoLegenda}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleSalvarLegenda(m);
                              } else if (e.key === 'Escape') {
                                handleCancelarEdicaoLegenda();
                              }
                            }}
                          />
                          <div style={{ display: 'flex', gap: '0.35rem', justifyContent: 'flex-end' }}>
                            <button
                              type="button"
                              disabled={salvandoLegenda}
                              onClick={handleCancelarEdicaoLegenda}
                              className="btn btn-secondary"
                              style={{ padding: '0.25rem 0.55rem', fontSize: '0.74rem' }}
                            >
                              Cancelar
                            </button>
                            <button
                              type="button"
                              disabled={salvandoLegenda}
                              onClick={() => handleSalvarLegenda(m)}
                              className="btn btn-primary"
                              style={{ padding: '0.25rem 0.6rem', fontSize: '0.74rem', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
                            >
                              {salvandoLegenda ? <Loader2 size={12} className="spin" /> : <Check size={12} />}
                              <span>Salvar</span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '0.4rem' }}>
                          {m.legenda ? (
                            <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-secondary)', lineHeight: 1.4, flex: 1 }}>
                              {m.legenda}
                            </p>
                          ) : podeEditarLegenda ? (
                            <button
                              type="button"
                              onClick={() => handleIniciarEdicaoLegenda(m)}
                              style={{
                                background: 'none',
                                border: 'none',
                                padding: 0,
                                cursor: 'pointer',
                                fontSize: '0.76rem',
                                color: '#64748b',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '0.25rem'
                              }}
                            >
                              <Edit2 size={12} />
                              <span>Adicionar legenda</span>
                            </button>
                          ) : null}

                          {m.legenda && podeEditarLegenda && (
                            <button
                              type="button"
                              onClick={() => handleIniciarEdicaoLegenda(m)}
                              title="Editar legenda"
                              style={{
                                background: 'none',
                                border: 'none',
                                padding: '0.15rem',
                                cursor: 'pointer',
                                color: '#64748b',
                                flexShrink: 0
                              }}
                            >
                              <Edit2 size={13} />
                            </button>
                          )}
                        </div>
                      )}

                      {/* <div style={{ fontSize: '0.73rem', color: '#64748b', display: 'flex', alignItems: 'center', gap: '0.3rem', marginTop: 'auto', paddingTop: '0.25rem' }}>
                        <Calendar size={12} />
                        <span>{formatarDataHoraBR(m.created_at)}</span>
                      </div> */}

                      {/* Ações de Moderação / Exclusão */}
                      {(isAdminOrGestor || podeExcluir) && (
                        <div style={{ display: 'flex', gap: '0.1rem', flexWrap: 'wrap', paddingTop: '0.55rem', marginTop: '0.35rem', borderTop: '1px solid var(--border-color, #e2e8f0)' }}>
                          {isAdminOrGestor && m.status !== 'APROVADO' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleModerar(m, 'APROVADO')}
                              className="btn btn-primary"
                              style={{ flex: 1, padding: '0.35rem 0.6rem', fontSize: '0.76rem', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '0.3rem', background: '#16a34a' }}
                            >
                              <Check size={14} />
                              <span>Aprovar</span>
                            </button>
                          )}

                          {isAdminOrGestor && m.status !== 'REJEITADO' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleModerar(m, 'REJEITADO')}
                              className="btn btn-secondary"
                              style={{ flex: 1, padding: '0.35rem 0.6rem', fontSize: '0.76rem', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '0.3rem', color: '#b45309' }}
                            >
                              <XCircle size={14} />
                              <span>{m.status === 'APROVADO' ? 'Ocultar' : 'Rejeitar'}</span>
                            </button>
                          )}

                          {podeExcluir && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleExcluir(m)}
                              className="btn btn-secondary"
                              style={{ padding: '0.35rem 0.55rem', fontSize: '0.76rem', color: 'var(--error)' }}
                              title="Excluir arquivo"
                            >
                              <Trash2 size={14} />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* ===================================================================== */}
      {/* MODAL DE UPLOAD DE FOTOS E VÍDEOS                                     */}
      {/* ===================================================================== */}
      {uploadModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={handleFecharUploadModal}
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.65)',
            backdropFilter: 'blur(4px)',
            zIndex: 9998,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1rem'
          }}
        >
          <div
            className="glass-panel"
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: '560px',
              maxHeight: '90vh',
              overflowY: 'auto',
              backgroundColor: '#ffffff',
              padding: '1.75rem',
              borderRadius: '16px',
              boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.2)'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem' }}>
                <Upload size={22} color="var(--accent-primary)" />
                <h3 style={{ margin: 0, fontSize: '1.2rem', fontWeight: 700 }}>
                  Compartilhar Fotos e Vídeos
                </h3>
              </div>
              <button
                type="button"
                onClick={handleFecharUploadModal}
                disabled={enviandoArquivos}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-secondary)' }}
              >
                <X size={20} />
              </button>
            </div>

            <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', marginBottom: '1rem' }}>
              Evento: <strong>{eventoSelecionado?.descricao}</strong>
              <>
                <br /><br />
                Compartilhe as fotos e os vídeos que você gravou para serem selecionados e inseridos no filme.
                {/* Os arquivos enviados ficarão <strong>aguardando aprovação</strong> de um Administrador ou Gestor antes de aparecerem na galeria. */}
              </>

            </p>

            {uploadErro && (
              <div className="alert alert-error" style={{ whiteSpace: 'pre-line', fontSize: '0.82rem', marginBottom: '1rem' }}>
                {uploadErro}
              </div>
            )}

            {/* Zona de Seleção */}
            <div
              onClick={() => !enviandoArquivos && fileInputRef.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (!enviandoArquivos) handleSelecionarArquivos(e.dataTransfer.files);
              }}
              style={{
                border: '2px dashed #93c5fd',
                borderRadius: '12px',
                padding: '1.75rem 1rem',
                textAlign: 'center',
                background: 'rgba(59, 130, 246, 0.04)',
                cursor: enviandoArquivos ? 'not-allowed' : 'pointer',
                marginBottom: '1rem'
              }}
            >
              <Upload size={28} color="var(--accent-primary)" style={{ marginBottom: '0.5rem' }} />
              <div style={{ fontWeight: 600, fontSize: '0.92rem', color: 'var(--text-primary)' }}>
                Clique para escolher ou arraste fotos e vídeos aqui
              </div>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: '0.25rem' }}>
                Fotos até 25 MB • Vídeos até 250 MB • Seleção múltipla permitida
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,video/*"
                multiple
                style={{ display: 'none' }}
                onChange={(e) => {
                  handleSelecionarArquivos(e.target.files);
                  e.target.value = '';
                }}
              />
            </div>

            {/* Legenda opcional */}
            {/* <div className="form-group" style={{ marginBottom: '1rem' }}>
              <label className="form-label" htmlFor="galeria-legenda">
                Legenda / Descrição (opcional)
              </label>
              <input
                id="galeria-legenda"
                type="text"
                className="form-input"
                placeholder="Ex: Dinâmica da manhã, Missa de encerramento..."
                value={legendaUpload}
                onChange={(e) => setLegendaUpload(e.target.value)}
                disabled={enviandoArquivos}
                maxLength={300}
              />
            </div> */}

            {/* Fila de Arquivos */}
            {filaUpload.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem', marginBottom: '1.25rem', maxHeight: '220px', overflowY: 'auto' }}>
                {filaUpload.map((item) => (
                  <div
                    key={item.localId}
                    style={{
                      padding: '0.65rem 0.8rem',
                      borderRadius: '8px',
                      border: '1px solid var(--border-color, #e2e8f0)',
                      background: 'var(--bg-secondary)',
                      fontSize: '0.82rem'
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', minWidth: 0 }}>
                        {item.tipo === 'VIDEO' ? <Film size={15} color="#7c3aed" /> : <ImageIcon size={15} color="#2563eb" />}
                        <span style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {item.file.name}
                        </span>
                        <span style={{ color: 'var(--text-secondary)', fontSize: '0.75rem', flexShrink: 0 }}>
                          ({formatarTamanhoArquivo(item.file.size)})
                        </span>
                      </div>

                      {item.status === 'PRONTO' && !enviandoArquivos && (
                        <button
                          type="button"
                          onClick={() => handleRemoverDaFila(item.localId)}
                          style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-secondary)' }}
                        >
                          <X size={15} />
                        </button>
                      )}
                      {item.status === 'CONCLUIDO' && <CheckCircle2 size={16} color="#16a34a" />}
                      {item.status === 'ERRO' && <AlertCircle size={16} color="#dc2626" />}
                    </div>

                    {item.status === 'ENVIANDO' && (
                      <div style={{ marginTop: '0.45rem' }}>
                        <div style={{ height: '6px', borderRadius: '999px', background: '#e2e8f0', overflow: 'hidden' }}>
                          <div style={{ width: `${item.progress}%`, height: '100%', background: 'var(--accent-primary)', transition: 'width 0.2s ease' }} />
                        </div>
                        <span style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>Enviando... {item.progress}%</span>
                      </div>
                    )}

                    {item.status === 'CONCLUIDO' && (
                      <div style={{ fontSize: '0.74rem', color: '#15803d', marginTop: '0.25rem' }}>
                        {isAdminOrGestor ? 'Enviado e publicado!' : 'Enviado — aguardando aprovação da coordenação.'}
                      </div>
                    )}

                    {item.status === 'ERRO' && (
                      <div style={{ fontSize: '0.74rem', color: '#dc2626', marginTop: '0.25rem' }}>
                        {item.erroMsg}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.65rem' }}>
              <button
                type="button"
                onClick={handleFecharUploadModal}
                disabled={enviandoArquivos}
                className="btn btn-secondary"
              >
                Fechar
              </button>
              <button
                type="button"
                onClick={handleIniciarEnvios}
                disabled={enviandoArquivos || filaUpload.every((f) => f.status === 'CONCLUIDO') || filaUpload.length === 0}
                className="btn btn-primary"
                style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem' }}
              >
                {enviandoArquivos ? <Loader2 size={16} className="spin" /> : <Upload size={16} />}
                <span>{enviandoArquivos ? 'Enviando...' : 'Enviar para o Drive'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* LIGHTBOX / PLAYER DE FOTO E VÍDEO                                     */}
      {/* ===================================================================== */}
      {midiaSelecionada && lightboxUrls && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setMidiaSelecionada(null)}
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.88)',
            backdropFilter: 'blur(6px)',
            zIndex: 9999,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1rem'
          }}
        >
          {midiasFiltradas.length > 1 && (
            <>
              <button
                type="button"
                aria-label="Anterior"
                onClick={(e) => {
                  e.stopPropagation();
                  const idx = midiasFiltradas.findIndex((i) => i.id === midiaSelecionada.id);
                  const prevIdx = (idx - 1 + midiasFiltradas.length) % midiasFiltradas.length;
                  setLightboxImgFallback(false);
                  setMidiaSelecionada(midiasFiltradas[prevIdx]);
                }}
                style={{
                  position: 'fixed',
                  left: '1rem',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  width: '44px',
                  height: '44px',
                  borderRadius: '50%',
                  border: 'none',
                  background: 'rgba(255,255,255,0.15)',
                  color: '#ffffff',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center'
                }}
              >
                <ChevronLeft size={24} />
              </button>
              <button
                type="button"
                aria-label="Próximo"
                onClick={(e) => {
                  e.stopPropagation();
                  const idx = midiasFiltradas.findIndex((i) => i.id === midiaSelecionada.id);
                  const nextIdx = (idx + 1) % midiasFiltradas.length;
                  setLightboxImgFallback(false);
                  setMidiaSelecionada(midiasFiltradas[nextIdx]);
                }}
                style={{
                  position: 'fixed',
                  right: '1rem',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  width: '44px',
                  height: '44px',
                  borderRadius: '50%',
                  border: 'none',
                  background: 'rgba(255,255,255,0.15)',
                  color: '#ffffff',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center'
                }}
              >
                <ChevronRight size={24} />
              </button>
            </>
          )}

          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: '920px',
              maxHeight: '92vh',
              background: '#ffffff',
              borderRadius: '16px',
              overflow: 'hidden',
              display: 'flex',
              flexDirection: 'column',
              boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.5)'
            }}
          >
            {/* Topo do Lightbox */}
            <div style={{ padding: '0.85rem 1.25rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--border-color, #e2e8f0)', gap: '0.75rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap', minWidth: 0 }}>
                <strong style={{ fontSize: '0.95rem', color: 'var(--text-primary)' }}>
                  Compartilhado por {midiaSelecionada.enviado_por_nome}
                </strong>
                {(isAdminOrGestor || midiaSelecionada.status !== 'REJEITADO') &&
                  renderStatusBadge(midiaSelecionada.status)}
                {isAdminOrGestor && (() => {
                  const seloLightbox = obterSeloQualidadeMidia(midiaSelecionada);
                  if (!seloLightbox) return null;
                  const ehWa = seloLightbox.tipo === 'WHATSAPP';
                  return (
                    <span
                      title={seloLightbox.tooltip}
                      style={{
                        fontSize: '0.7rem',
                        fontWeight: 600,
                        padding: '0.15rem 0.5rem',
                        borderRadius: '999px',
                        background: ehWa ? '#f0fdf4' : '#fffbeb',
                        border: `1px solid ${ehWa ? '#bbf7d0' : '#fde68a'}`,
                        color: ehWa ? '#15803d' : '#b45309'
                      }}
                    >
                      {seloLightbox.label}
                    </span>
                  );
                })()}
              </div>
              <button
                type="button"
                onClick={() => setMidiaSelecionada(null)}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-secondary)' }}
              >
                <X size={22} />
              </button>
            </div>

            {/* Área de Mídia */}
            <div style={{ background: '#0f172a', display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '320px', maxHeight: '66vh', overflow: 'hidden' }}>
              {midiaSelecionada.tipo_midia === 'VIDEO' ? (
                lightboxUrls.isSigned ? (
                  <video
                    key={lightboxUrls.videoStreamUrl}
                    src={lightboxUrls.videoStreamUrl}
                    controls
                    playsInline
                    style={{ width: '100%', maxHeight: '66vh', background: '#000000' }}
                  />
                ) : (
                  <iframe
                    title={midiaSelecionada.nome_arquivo}
                    src={lightboxUrls.videoIframeUrl}
                    allow="autoplay; fullscreen"
                    allowFullScreen
                    style={{ width: '100%', height: '62vh', border: 'none' }}
                  />
                )
              ) : (
                <img
                  key={`${midiaSelecionada.id}-${lightboxImgFallback ? 'fb' : 'main'}`}
                  src={
                    lightboxImgFallback && lightboxUrls.fallbackImageUrl
                      ? lightboxUrls.fallbackImageUrl
                      : lightboxUrls.imageUrl
                  }
                  alt={midiaSelecionada.legenda || midiaSelecionada.nome_arquivo}
                  referrerPolicy="no-referrer"
                  onError={() => {
                    if (!lightboxImgFallback && lightboxUrls.fallbackImageUrl) {
                      setLightboxImgFallback(true);
                    }
                  }}
                  style={{ maxWidth: '100%', maxHeight: '66vh', objectFit: 'contain', display: 'block' }}
                />
              )}
            </div>

            {/* Rodapé do Lightbox */}
            <div style={{ padding: '0.95rem 1.25rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
              <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', flex: '1 1 280px', minWidth: 0 }}>
                {editandoLegendaId === midiaSelecionada.id ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap', marginBottom: '0.35rem' }}>
                    <input
                      type="text"
                      className="form-input"
                      style={{ flex: '1 1 200px', padding: '0.4rem 0.65rem', fontSize: '0.84rem' }}
                      placeholder="Digite a legenda..."
                      value={textoLegendaEdit}
                      onChange={(e) => setTextoLegendaEdit(e.target.value)}
                      maxLength={300}
                      autoFocus
                      disabled={salvandoLegenda}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleSalvarLegenda(midiaSelecionada);
                        } else if (e.key === 'Escape') {
                          handleCancelarEdicaoLegenda();
                        }
                      }}
                    />
                    <button
                      type="button"
                      disabled={salvandoLegenda}
                      onClick={() => handleSalvarLegenda(midiaSelecionada)}
                      className="btn btn-primary"
                      style={{ padding: '0.4rem 0.75rem', fontSize: '0.78rem', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
                    >
                      {salvandoLegenda ? <Loader2 size={13} className="spin" /> : <Check size={14} />}
                      <span>Salvar</span>
                    </button>
                    <button
                      type="button"
                      disabled={salvandoLegenda}
                      onClick={handleCancelarEdicaoLegenda}
                      className="btn btn-secondary"
                      style={{ padding: '0.4rem 0.65rem', fontSize: '0.78rem' }}
                    >
                      Cancelar
                    </button>
                  </div>
                ) : (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', marginBottom: '0.25rem', flexWrap: 'wrap' }}>
                    {midiaSelecionada.legenda ? (
                      <span style={{ color: 'var(--text-primary)', fontWeight: 500 }}>
                        {midiaSelecionada.legenda}
                      </span>
                    ) : null}
                    {(isAdminOrGestor || (midiaSelecionada.user_id === user?.id && midiaSelecionada.status === 'PENDENTE')) && (
                      <button
                        type="button"
                        onClick={() => handleIniciarEdicaoLegenda(midiaSelecionada)}
                        className="btn btn-secondary"
                        style={{ padding: '0.2rem 0.5rem', fontSize: '0.74rem', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
                        title="Editar legenda"
                      >
                        <Edit2 size={12} />
                        <span>{midiaSelecionada.legenda ? 'Editar legenda' : 'Adicionar legenda'}</span>
                      </button>
                    )}
                  </div>
                )}
                <div>
                  {midiaSelecionada.nome_arquivo} • {formatarTamanhoArquivo(midiaSelecionada.tamanho_bytes)} • {formatarDataHoraBR(midiaSelecionada.created_at)}
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                {lightboxUrls.downloadUrl && (
                  <a
                    href={lightboxUrls.downloadUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    download={midiaSelecionada.nome_arquivo}
                    className="btn btn-secondary"
                    style={{ padding: '0.45rem 0.85rem', fontSize: '0.82rem', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
                  >
                    {midiaSelecionada.tipo_midia === 'VIDEO' && !lightboxUrls.isSigned ? <ExternalLink size={15} /> : <Download size={15} />}
                    <span>Baixar</span>
                  </a>
                )}

                {isAdminOrGestor && midiaSelecionada.status !== 'APROVADO' && (
                  <button
                    type="button"
                    disabled={moderandoId === midiaSelecionada.id}
                    onClick={() => handleModerar(midiaSelecionada, 'APROVADO')}
                    className="btn btn-primary"
                    style={{ padding: '0.45rem 0.85rem', fontSize: '0.82rem', background: '#16a34a', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
                  >
                    <Check size={15} />
                    <span>Aprovar</span>
                  </button>
                )}

                {isAdminOrGestor && midiaSelecionada.status !== 'REJEITADO' && (
                  <button
                    type="button"
                    disabled={moderandoId === midiaSelecionada.id}
                    onClick={() => handleModerar(midiaSelecionada, 'REJEITADO')}
                    className="btn btn-secondary"
                    style={{ padding: '0.45rem 0.85rem', fontSize: '0.82rem', color: '#b45309', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
                  >
                    <XCircle size={15} />
                    <span>{midiaSelecionada.status === 'APROVADO' ? 'Ocultar' : 'Rejeitar'}</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
