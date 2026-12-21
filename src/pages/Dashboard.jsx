import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';
import { Users, Info, Edit2, Trash2, CheckCircle2, ClipboardCheck, Tent, Calendar, MapPin, Clock, ArrowRight, X, Images } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';

const formatarDataBR = (dataStr) => {
  if (!dataStr) return '';
  const apenasData = dataStr.split('T')[0];
  const partes = apenasData.split('-');
  if (partes.length === 3) {
    const [ano, mes, dia] = partes;
    return `${dia}/${mes}/${ano}`;
  }
  return dataStr;
};

const formatarPeriodoEvento = (evento) => {
  if (!evento) return '';
  if (evento.data_inicio && evento.data_fim) {
    return `${formatarDataBR(evento.data_inicio)} a ${formatarDataBR(evento.data_fim)}`;
  }
  if (evento.data_inicio) {
    return formatarDataBR(evento.data_inicio);
  }
  return '';
};

export const Dashboard = () => {
  const { user, userProfile, pessoaProfile: authPessoaProfile, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const [afilhados, setAfilhados] = useState([]);
  const [padrinho, setPadrinho] = useState(null);
  const [madrinha, setMadrinha] = useState(null);
  const [pessoaProfile, setPessoaProfile] = useState(authPessoaProfile || null);
  const [ano, setAno] = useState(null);
  const [loading, setLoading] = useState(true);

  const [eventosAtivos, setEventosAtivos] = useState([]);
  const [eventoAtivo, setEventoAtivo] = useState(null);
  const [inscricaoAtual, setInscricaoAtual] = useState(null);
  const [isUpdatingInscricao, setIsUpdatingInscricao] = useState(false);

  const [eventoConvite, setEventoConvite] = useState(null);
  const [showConviteInscricao, setShowConviteInscricao] = useState(false);
  const [pendentesGaleria, setPendentesGaleria] = useState(0);
  const [eventoPendenteGaleriaId, setEventoPendenteGaleriaId] = useState(null);

  const handleAdiarConvite = useCallback(() => {
    setShowConviteInscricao(false);
  }, []);

  useEffect(() => {
    if (userProfile) {
      loadDashboardData();
    }
  }, [userProfile]);

  useEffect(() => {
    if (!showConviteInscricao) return;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        handleAdiarConvite();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showConviteInscricao, handleAdiarConvite]);

  const handleInscreverAgora = () => {
    setShowConviteInscricao(false);
    if (!eventoConvite?.id) {
      navigate('/minhas-inscricoes');
      return;
    }
    if (pessoaProfile?.id) {
      navigate(`/inscricao/${pessoaProfile.id}?eventoId=${eventoConvite.id}`);
    } else {
      navigate(`/inscricao?eventoId=${eventoConvite.id}`);
    }
  };

  const loadDashboardData = async () => {
    setLoading(true);

    try {
      // 1. Fetch user's apc_pessoa mapping
      let currentPessoa = null;
      const { data: pessoaData, error: pessoaErr } = await supabase
        .from('apc_pessoa')
        .select('*')
        .eq('user_id', user.id)
        .maybeSingle();

      if (!pessoaErr && pessoaData) {
        currentPessoa = pessoaData;
        setPessoaProfile(currentPessoa);
      }

      // Buscar eventos ativos
      const { data: eventosData } = await supabase
        .from('apc_evento')
        .select('id, descricao, equipes, data_inicio, data_fim, local, tema, galeria_privada')
        .eq('status', 'ATIVO')
        .order('data_inicio', { ascending: false });

      // Se ADMIN/GESTOR, busca contagem de mídias pendentes na galeria
      const perfilAtual = userProfile?.perfil;
      if (perfilAtual === 'ADMIN' || perfilAtual === 'GESTOR') {
        const { data: pendentesSample, count } = await supabase
          .from('apc_midia')
          .select('evento_id', { count: 'exact' })
          .eq('status', 'PENDENTE')
          .order('created_at', { ascending: false })
          .limit(1);
        setPendentesGaleria(typeof count === 'number' ? count : 0);
        setEventoPendenteGaleriaId(pendentesSample?.[0]?.evento_id || null);
      } else {
        setPendentesGaleria(0);
        setEventoPendenteGaleriaId(null);
      }

      const eventos = eventosData || [];
      setEventosAtivos(eventos);

      if (eventos.length > 0) {
        const primeiroEvento = eventos[0];
        setEventoAtivo(primeiroEvento);

        // Buscar inscrições do usuário nos eventos ativos
        let inscricoesUsuario = [];
        if (currentPessoa) {
          const { data: inscricoesData } = await supabase
            .from('apc_acampamento')
            .select('*')
            .in('evento_id', eventos.map((ev) => ev.id))
            .eq('pessoa_id', currentPessoa.id);

          inscricoesUsuario = inscricoesData || [];
          const inscricaoPrimeiro = inscricoesUsuario.find((i) => i.evento_id === primeiroEvento.id) || null;
          setInscricaoAtual(inscricaoPrimeiro);
        } else {
          setInscricaoAtual(null);
        }

        // Avaliar se deve exibir o convite de inscrição (oculta para ADMIN/GESTOR e quando há troca de senha obrigatória)
        const perfilUsuario = userProfile?.perfil;
        const ehAdminOuGestor = perfilUsuario === 'ADMIN' || perfilUsuario === 'GESTOR';
        if (!ehAdminOuGestor && !userProfile?.deve_alterar_senha) {
          const eventosInscritosIds = new Set(inscricoesUsuario.map((i) => i.evento_id));
          const eventoPendente = eventos.find((ev) => !eventosInscritosIds.has(ev.id)) || null;

          if (eventoPendente) {
            setEventoConvite(eventoPendente);
            setShowConviteInscricao(true);
          } else {
            setEventoConvite(null);
            setShowConviteInscricao(false);
          }
        } else {
          setEventoConvite(null);
          setShowConviteInscricao(false);
        }
      } else {
        setEventoAtivo(null);
        setInscricaoAtual(null);
        setEventoConvite(null);
        setShowConviteInscricao(false);
      }

      if (currentPessoa) {
        if (currentPessoa.tipo_pessoa === 'PADRINHO' || currentPessoa.tipo_pessoa === 'MADRINHA') {
          // Buscar afilhados vinculados a este padrinho/madrinha
          const { data: vinculos, error: errV } = await supabase
            .from('apc_vinculo')
            .select('afilhado_id, madrinha_id, padrinho_id, ano')
            .eq(currentPessoa.tipo_pessoa === 'PADRINHO' ? 'padrinho_id' : 'madrinha_id', currentPessoa.id);

          if (!errV && vinculos && vinculos.length > 0) {
            const idsAfilhados = vinculos.map(v => v.afilhado_id);
            const idsPadrinhos = vinculos.map(v => v.padrinho_id);
            const idsMadrinhas = vinculos.map(v => v.madrinha_id);
            const allIds = [...new Set([...idsAfilhados, ...idsPadrinhos, ...idsMadrinhas])].filter(Boolean);

            const { data: perfis, error: errP } = await supabase
              .from('apc_pessoa')
              .select('*')
              .in('id', allIds);

            if (!errP && perfis) {
              const afilhadosMapeados = idsAfilhados.map(id => {
                const p = perfis.find(perfil => perfil.id === id);
                const v = vinculos.find(v => v.afilhado_id === id);

                const padrinhoPerfil = perfis.find(perfil => perfil.id === v?.padrinho_id);
                const madrinhaPerfil = perfis.find(perfil => perfil.id === v?.madrinha_id);

                return {
                  ...p,
                  ano: v ? v.ano : null,
                  nomePadrinho: padrinhoPerfil ? padrinhoPerfil.nome : 'Desconhecido',
                  nomeMadrinha: madrinhaPerfil ? madrinhaPerfil.nome : 'Desconhecido'
                };
              });
              setAfilhados(afilhadosMapeados);
            }
          }
        }
        else if (currentPessoa.tipo_pessoa === 'AFILHADO') {
          // Buscar o padrinho deste afilhado
          const { data: vinculo, error: errV } = await supabase
            .from('apc_vinculo')
            .select('padrinho_id, madrinha_id, ano')
            .eq('afilhado_id', currentPessoa.id)
            .maybeSingle();

          if (!errV && vinculo) {
            setAno(vinculo.ano);

            if (vinculo.padrinho_id) {
              const { data: pData } = await supabase.from('apc_pessoa').select('*').eq('id', vinculo.padrinho_id).single();
              if (pData) setPadrinho(pData);
            }
            if (vinculo.madrinha_id) {
              const { data: mData } = await supabase.from('apc_pessoa').select('*').eq('id', vinculo.madrinha_id).single();
              if (mData) setMadrinha(mData);
            }
          }
        }
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const handleToggleInscricao = async (checked) => {
    if (!eventoAtivo || !pessoaProfile) return;

    setIsUpdatingInscricao(true);
    try {
      if (checked) {
        // Criar inscrição
        const { data, error } = await supabase
          .from('apc_acampamento')
          .insert([{
            evento_id: eventoAtivo.id,
            pessoa_id: pessoaProfile.id,
            equipe: []
          }])
          .select()
          .single();

        if (error) throw error;
        setInscricaoAtual(data);
      } else {
        // Remover inscrição
        if (inscricaoAtual) {
          const { error } = await supabase
            .from('apc_acampamento')
            .delete()
            .eq('id', inscricaoAtual.id);

          if (error) throw error;
          setInscricaoAtual(null);
        }
      }
    } catch (err) {
      console.error('Erro ao atualizar inscrição:', err.message);
      alert('Não foi possível atualizar a inscrição: ' + err.message);
    } finally {
      setIsUpdatingInscricao(false);
    }
  };

  if (authLoading) {
    return <div className="main-content"><p>Verificando sessão...</p></div>;
  }

  if (!userProfile) {
    return (
      <div className="main-content">
        <div className="glass-panel" style={{ padding: '2rem', maxWidth: '500px', margin: '2rem auto', textAlign: 'center' }}>
          <h2 style={{ marginBottom: '1rem', color: 'var(--accent-primary)' }}>Sessão Expirada</h2>
          <p style={{ marginBottom: '2rem' }}>Não foi possível carregar seu perfil. Sua sessão pode ter expirado ou houve um problema de conexão. Por favor, faça login novamente.</p>

          <button
            className="btn btn-primary"
            style={{ width: '100%', justifyContent: 'center' }}
            onClick={async () => {
              await supabase.auth.signOut();
              window.location.href = '/login';
            }}
          >
            Ir para o Login
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="main-content">
      <div className="glass-panel" style={{ padding: '1.5rem', marginBottom: '2rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
        <h1 style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', margin: 0, fontSize: '1.75rem', flexWrap: 'wrap' }}>
          <Users size={32} color="var(--accent-primary)" />
          Meu Painel
        </h1>
        <div>
          <p style={{ margin: 0, fontSize: '1.1rem' }}>
            Olá, <strong style={{ color: 'var(--text-primary)' }}>{userProfile.nome}</strong>!
          </p>
          {/* <div style={{ marginTop: '0.5rem', display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
            {userProfile.perfil === 'PENDENTE' && (
              <span style={{ fontSize: '0.875rem', color: 'var(--text-secondary)' }}>
                (Aguardando aprovação do administrador)
              </span>
            )}
          </div> */}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', flexWrap: 'wrap' }}>
            {eventosAtivos.length > 0 ? (
              eventosAtivos.map((evento) => (
                <Link
                  key={evento.id}
                  to={`/minhas-inscricoes`}
                  className="btn btn-tertiary"
                  style={{ padding: '0.5rem 1rem', fontSize: '0.875rem', display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}
                >
                  <ClipboardCheck size={14} />
                  <span>Ficha de Inscrição - {evento.descricao}</span>
                </Link>
              ))
            ) : pessoaProfile?.id ? (
              <Link
                to={`/editar-pessoa/${pessoaProfile.id}`}
                className="btn btn-tertiary"
                style={{ padding: '0.5rem 1rem', fontSize: '0.875rem' }}
              >
                <Edit2 size={16} />
                <span style={{ marginLeft: '0.5rem' }}>Atualizar dados cadastrais</span>
              </Link>
            ) : null}
          </div>
        </div>
      </div>

      <div className="glass-panel" style={{ padding: '2rem', marginBottom: '1rem' }}>
        <h4 style={{ fontWeight: 'bold', fontSize: '1rem', marginBottom: '1rem' }}>Meus Dados</h4>
        <hr style={{ border: 'none', borderTop: '1px solid #d1dff0ff', marginBottom: '1rem' }} />

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem', marginTop: '1rem', marginBottom: '1rem' }}>
          <div>
            <strong style={{ display: 'block', marginBottom: '0.25rem' }}>Nome Completo</strong>
            {userProfile.nome || '-'}
          </div>
          <div>
            <strong style={{ display: 'block', marginBottom: '0.25rem' }}>E-mail</strong>
            {userProfile.email || '-'}
          </div>
          <div>
            <strong style={{ display: 'block', marginBottom: '0.25rem' }}>Telefone</strong>
            {pessoaProfile?.telefone || userProfile.telefone || '-'}
          </div>
          <div>
            <strong style={{ display: 'block', marginBottom: '0.25rem' }}>Data de Nascimento</strong>
            {pessoaProfile?.data_nascimento ? new Date(pessoaProfile.data_nascimento).toLocaleDateString('pt-BR') : '-'}
          </div>
        </div>
      </div>

      {/* Atalho para Galeria de Fotos e Vídeos */}
      <div
        className="glass-panel"
        style={{
          padding: '1.35rem 1.75rem',
          marginBottom: '1.25rem',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '1rem',
          borderLeft: '4px solid #7c3aed'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem', flex: '1 1 240px' }}>
          <div
            style={{
              width: '44px',
              height: '44px',
              borderRadius: '12px',
              background: 'linear-gradient(135deg, #2563eb, #7c3aed)',
              color: '#ffffff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
              boxShadow: '0 4px 12px rgba(37, 99, 235, 0.2)'
            }}
          >
            <Images size={22} />
          </div>
          <div>
            <h4 style={{ fontWeight: 'bold', fontSize: '1rem', margin: '0 0 0.2rem 0' }}>
              Galeria de Fotos e Vídeos
            </h4>
            <p style={{ margin: 0, fontSize: '0.875rem', color: 'var(--text-secondary)' }}>
              {eventoAtivo
                ? `Veja e compartilhe fotos e vídeos de ${eventoAtivo.descricao}.`
                : 'Compartilhe e reviva os melhores momentos dos acampamentos.'}
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
          {(userProfile.perfil === 'ADMIN' || userProfile.perfil === 'GESTOR') && pendentesGaleria > 0 && (
            <Link
              to={
                eventoPendenteGaleriaId
                  ? `/galeria?eventoId=${eventoPendenteGaleriaId}&aba=PENDENTES`
                  : '/galeria?aba=PENDENTES'
              }
              className="btn btn-secondary"
              style={{
                padding: '0.5rem 0.95rem',
                fontSize: '0.85rem',
                borderColor: '#ea580c',
                background: 'rgba(234, 88, 12, 0.1)',
                color: '#c2410c',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.4rem'
              }}
            >
              <Clock size={15} />
              <span>{pendentesGaleria} aguardando aprovação</span>
            </Link>
          )}
          <Link
            to={eventoAtivo ? `/galeria?eventoId=${eventoAtivo.id}` : '/galeria'}
            className="btn btn-primary"
            style={{ padding: '0.55rem 1.05rem', fontSize: '0.875rem', display: 'inline-flex', alignItems: 'center', gap: '0.45rem' }}
          >
            <Images size={16} />
            <span>Abrir Galeria</span>
            <ArrowRight size={15} />
          </Link>
        </div>
      </div>

      {(pessoaProfile?.tipo_pessoa === 'PADRINHO' || pessoaProfile?.tipo_pessoa === 'MADRINHA') && (
        <div className="glass-panel" style={{ padding: '2rem', marginBottom: '2rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <h4 style={{ fontWeight: 'bold', fontSize: '1rem', marginBottom: '0.5rem' }}>Meus Afilhados</h4>
              <p style={{ color: 'var(--text-secondary)', margin: 0 }}>
                Você tem <strong style={{ color: 'var(--accent-primary)' }}>{afilhados.length}</strong> afilhados vinculados a você.
              </p>
            </div>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', flexWrap: 'wrap' }}>
            <Link
              to="/meus-afilhados"
              className="btn btn-primary"
              style={{ padding: '0.5rem 1rem' }}
            >
              Ver e Editar Afilhados
            </Link>
          </div>
        </div>
      )}

      {pessoaProfile?.tipo_pessoa === 'AFILHADO' && (
        <div className="glass-panel" style={{ padding: '2rem' }}>
          <h4 style={{ fontWeight: 'bold', fontSize: '1rem', marginBottom: '1rem' }}>Meus Padrinhos {ano && <span style={{ fontWeight: 'bold', color: 'var(--accent-primary)', marginBottom: '1rem' }}>Turma {ano}</span>}</h4>

          {loading ? (
            <p>Carregando...</p>
          ) : (!padrinho && !madrinha) ? (
            <div style={{ textAlign: 'center', padding: '3rem 1rem', color: 'var(--text-secondary)' }}>
              <p>Você ainda não foi vinculado a nenhum Padrinho/Madrinha.</p>
            </div>
          ) : (
            <>

              <div className="form-grid">
                {padrinho && (
                  <div style={{ background: 'var(--bg-secondary)', padding: '1.5rem', borderRadius: '8px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', marginBottom: '1rem' }}>
                      <div style={{ width: '32px', height: '32px', borderRadius: '24px', background: 'var(--accent-primary)', color: 'white', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1rem', fontWeight: 'bold' }}>
                        {padrinho.nome.charAt(0).toUpperCase()}
                      </div>
                      <div>
                        <h3 style={{ margin: 0, fontSize: '1.125rem' }}>{padrinho.nome}</h3>
                        <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.875rem' }}>{padrinho.email}</p>
                      </div>
                    </div>
                    <p style={{ margin: 0, fontSize: '0.875rem' }}><strong>Telefone:</strong> {padrinho.telefone || 'Não informado'}</p>
                  </div>
                )}

                {madrinha && (
                  <div style={{ background: 'var(--bg-secondary)', padding: '1.5rem', borderRadius: '8px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', marginBottom: '1rem' }}>
                      <div style={{ width: '32px', height: '32px', borderRadius: '24px', background: 'var(--accent-secondary)', color: 'white', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1rem', fontWeight: 'bold' }}>
                        {madrinha.nome.charAt(0).toUpperCase()}
                      </div>
                      <div>
                        <h3 style={{ margin: 0, fontSize: '1.125rem' }}>{madrinha.nome}</h3>
                        <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.875rem' }}>{madrinha.email}</p>
                      </div>
                    </div>
                    <p style={{ margin: 0, fontSize: '0.875rem' }}><strong>Telefone:</strong> {madrinha.telefone || 'Não informado'}</p>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {eventoAtivo && pessoaProfile && userProfile.perfil !== 'PENDENTE' && (
        <div className="glass-panel" style={{ padding: '2rem', marginBottom: '2rem', marginTop: '1rem', borderLeft: '4px solid var(--success)' }}>
          <h4 style={{ fontWeight: 'bold', fontSize: '1rem', marginBottom: '1rem' }}>Confirmação para {eventoAtivo.descricao}</h4>
          {inscricaoAtual ? (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'rgba(16, 185, 129, 0.1)', padding: '1rem', borderRadius: '8px', border: '1px solid rgba(16, 185, 129, 0.2)' }}>
              <span style={{ color: 'var(--success)', fontWeight: '600', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <CheckCircle2 size={20} />
                {pessoaProfile.tipo_pessoa.charAt(0) + pessoaProfile.tipo_pessoa.slice(1).toLowerCase()} está confirmado(a) no {eventoAtivo.descricao}
              </span>
              <button
                onClick={() => handleToggleInscricao(false)}
                disabled={isUpdatingInscricao}
                className="btn btn-secondary"
                style={{ padding: '0.4rem', color: 'var(--error)' }}
                title="Remover confirmação"
              >
                <Trash2 size={18} />
              </button>
            </div>
          ) : (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'var(--bg-secondary)', padding: '1rem', borderRadius: '8px', border: '1px solid var(--border-color)', flexWrap: 'wrap', gap: '1rem' }}>
              <span style={{ color: 'var(--text-secondary)' }}>
                Você ainda não confirmou presença no <strong style={{ color: 'var(--accent-primary)' }}>{eventoAtivo.descricao}</strong>.
              </span>
              <button
                onClick={() => handleToggleInscricao(true)}
                disabled={isUpdatingInscricao}
                className="btn btn-primary"
                style={{ padding: '0.5rem 1rem' }}
              >
                Confirmar Inscrição
              </button>
            </div>
          )}
        </div>
      )}

      {/* Modal de Convite para Inscrição no Evento Ativo */}
      {showConviteInscricao && eventoConvite && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-convite-inscricao-titulo"
          onClick={handleAdiarConvite}
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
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
              maxWidth: '460px',
              backgroundColor: '#ffffff',
              padding: '2rem',
              borderRadius: '16px',
              boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.2), 0 10px 10px -5px rgba(0, 0, 0, 0.1)',
              position: 'relative'
            }}
          >
            <button
              type="button"
              onClick={handleAdiarConvite}
              aria-label="Fechar aviso"
              style={{
                position: 'absolute',
                top: '1rem',
                right: '1rem',
                background: 'none',
                border: 'none',
                cursor: 'pointer',
                color: 'var(--text-secondary)',
                padding: '0.25rem',
                borderRadius: '6px'
              }}
            >
              <X size={20} />
            </button>

            <div style={{ textAlign: 'center', marginBottom: '1.25rem' }}>
              <div
                style={{
                  width: '56px',
                  height: '56px',
                  borderRadius: '50%',
                  backgroundColor: 'rgba(37, 99, 235, 0.1)',
                  color: '#2563eb',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  marginBottom: '1rem'
                }}
              >
                <Tent size={28} />
              </div>

              <h2
                id="modal-convite-inscricao-titulo"
                style={{ fontSize: '1.35rem', fontWeight: 'bold', margin: '0 0 0.5rem 0', color: 'var(--text-primary)' }}
              >
                Inscrições Abertas!
              </h2>

              <p style={{ fontSize: '0.925rem', color: 'var(--text-secondary)', margin: 0, lineHeight: 1.5 }}>
                Olá, <strong style={{ color: 'var(--text-primary)' }}>{userProfile.nome?.split(' ')[0] || 'participante'}</strong>! Percebemos que você ainda não está inscrito(a) no evento <strong style={{ color: 'var(--accent-primary)' }}>{eventoConvite.descricao}</strong>. Deseja fazer sua inscrição agora?
              </p>
            </div>

            {(eventoConvite.tema || formatarPeriodoEvento(eventoConvite) || eventoConvite.local) && (
              <div
                style={{
                  background: 'var(--bg-secondary)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '10px',
                  padding: '0.85rem 1rem',
                  marginBottom: '1.5rem',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.45rem',
                  fontSize: '0.85rem',
                  color: 'var(--text-secondary)'
                }}
              >
                {eventoConvite.tema && (
                  <div style={{ fontWeight: '600', color: 'var(--text-primary)' }}>
                    {eventoConvite.tema}
                  </div>
                )}
                {formatarPeriodoEvento(eventoConvite) && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                    <Calendar size={15} color="var(--accent-primary)" style={{ flexShrink: 0 }} />
                    <span>{formatarPeriodoEvento(eventoConvite)}</span>
                  </div>
                )}
                {eventoConvite.local && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                    <MapPin size={15} color="#dc2626" style={{ flexShrink: 0 }} />
                    <span>{eventoConvite.local}</span>
                  </div>
                )}
              </div>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              <button
                type="button"
                onClick={handleInscreverAgora}
                className="btn btn-primary"
                style={{ width: '100%', justifyContent: 'center', padding: '0.75rem', fontWeight: '600', display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}
              >
                <span>Inscrever-se agora</span>
                <ArrowRight size={18} />
              </button>

              {/* <button
                type="button"
                onClick={handleAdiarConvite}
                className="btn btn-secondary"
                style={{ width: '100%', justifyContent: 'center', padding: '0.65rem', color: 'var(--text-secondary)', display: 'inline-flex', alignItems: 'center', gap: '0.45rem' }}
              >
                <Clock size={16} />
                <span>Mais tarde</span>
              </button> */}
            </div>
          </div>
        </div>
      )}

    </div>
  );
};
