import { useState, useEffect } from "react";
import {
  collection, addDoc, updateDoc, deleteDoc,
  doc, onSnapshot, query, orderBy
} from "firebase/firestore";
import {
  signInWithEmailAndPassword, signOut,
  onAuthStateChanged, sendPasswordResetEmail,
  setPersistence, browserLocalPersistence, browserSessionPersistence
} from "firebase/auth";
import { db, auth } from "./firebase";

// ── helpers ───────────────────────────────────────────────────
const todayISO  = () => new Date().toISOString().split("T")[0];
const fmt       = (v) => Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const initial   = (n) => (n || "?").charAt(0).toUpperCase();
const ptDate    = (iso) => iso ? new Date(iso + "T12:00").toLocaleDateString("pt-BR") : "—";
const mesAno    = () => new Date().toLocaleDateString("pt-BR", { month: "long", year: "numeric" });

// Adiciona dias a uma data ISO
const addDias = (iso, dias) => {
  const d = new Date(iso + "T12:00");
  d.setDate(d.getDate() + dias);
  return d.toISOString().split("T")[0];
};

// Dias entre hoje e uma data ISO (positivo = futuro, negativo = passado)
const diffDias = (iso) => {
  if (!iso) return -999;
  const hoje = new Date(); hoje.setHours(0,0,0,0);
  const alvo = new Date(iso + "T12:00"); alvo.setHours(0,0,0,0);
  return Math.round((alvo - hoje) / 86400000);
};

// Periodicidade → dias
const perioDias = (p) => p === "semestral" ? 180 : p === "trimestral" ? 90 : 30;

// Valor mensal equivalente conforme periodicidade
const valorMensal = (valor, perio) => {
  if (perio === "trimestral") return valor / 3;
  if (perio === "semestral")  return valor / 6;
  return valor;
};

// ── LÓGICA DE CICLOS ──────────────────────────────────────────
// Cada pagamento tem: { data, valor, obs, cicloInicio, cicloFim }
// O sistema verifica se o ciclo atual está coberto

// Retorna o ciclo atual { inicio, fim } baseado no vencimento
function getCicloAtual(vencimento, periodicidade) {
  const dias = perioDias(periodicidade || "mensal");
  return {
    inicio: addDias(vencimento, -dias),
    fim:    vencimento,
  };
}

// Verifica se algum pagamento cobre uma data específica
function cicloEstaCoberto(pagamentos, vencimento, periodicidade) {
  if (!pagamentos || pagamentos.length === 0) return false;
  const ciclo = getCicloAtual(vencimento, periodicidade);
  return pagamentos.some(p => {
    if (!p.cicloFim) {
      // Compatibilidade com pagamentos antigos sem ciclo — usa data do pagamento
      const pagoD = new Date(p.data + "T12:00");
      const prevD = new Date(ciclo.inicio + "T12:00");
      return pagoD > prevD;
    }
    const fim = new Date(p.cicloFim + "T12:00");
    const venc = new Date(vencimento + "T12:00");
    return fim >= venc;
  });
}

// Verifica se o próximo ciclo já está coberto
function proximoCicloCoberto(pagamentos, vencimento) {
  if (!pagamentos || pagamentos.length === 0) return false;
  return pagamentos.some(p => {
    if (!p.cicloFim) return false;
    const fim  = new Date(p.cicloFim + "T12:00");
    const venc = new Date(vencimento + "T12:00");
    return fim > venc;
  });
}

// Status completo: pago / adiantado / pendente / atrasado
function getPagamentoStatus(client) {
  const venc = client.vencimento;
  if (!venc) return "pendente";
  const cicloOk   = cicloEstaCoberto(client.pagamentos, venc, client.periodicidade);
  const proxOk    = proximoCicloCoberto(client.pagamentos, venc);
  if (cicloOk && proxOk) return "adiantado";
  if (cicloOk)           return "pago";
  return "pendente";
}

function getStatus(client) {
  const venc = client.vencimento;
  if (!venc) return "atrasado";
  const diff    = diffDias(venc);
  const pagSt   = getPagamentoStatus(client);
  if (diff < 0 && pagSt === "pendente") return "atrasado";
  return "pago"; // em dia (ou adiantado — ambos são "pago" pro card)
}
const maskTel = (v) => {
  const d = v.replace(/\D/g, "").slice(0, 11);
  if (d.length <= 10) return d.replace(/(\d{2})(\d{4})(\d{0,4})/, "($1) $2-$3").replace(/-$/, "");
  return d.replace(/(\d{2})(\d{5})(\d{0,4})/, "($1) $2-$3").replace(/-$/, "");
};
const maskMac = (v) => {
  const d = v.replace(/[^0-9a-fA-F]/g, "").slice(0, 12).toUpperCase();
  return d.match(/.{1,2}/g)?.join(":") || d;
};
const maskValor = (v) => {
  const d = v.replace(/\D/g, "");
  if (!d) return "";
  const n = (parseInt(d) / 100).toFixed(2);
  return Number(n).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
};
const unMaskValor = (v) => parseFloat(v.replace(/[^\d,]/g, "").replace(",", ".")) || 0;

// ── Temas ─────────────────────────────────────────────────────
const THEMES = {
  dark: {
    bg:"#060e24", bgGrad:"linear-gradient(160deg,#0d1a3a 0%,#060e24 50%)",
    bgCard:"rgba(255,255,255,0.05)", bgCard2:"#081428", bgHeader:"rgba(6,14,36,0.95)",
    border:"rgba(77,138,255,0.15)", border2:"rgba(77,138,255,0.08)",
    blue:"#2563ff", blueBright:"#4d8aff", blueLight:"#7eb3ff", blueDark:"#1040cc",
    blueGlow:"#2563ff35", blueGlow2:"#2563ff12", neon:"#00d4ff",
    white:"#f0f6ff", textLight:"#cce0ff", textMuted:"#7aa0d4", textDim:"#3a5a8a",
    success:"#00e5a0", successGlow:"#00e5a020",
    warning:"#ffb830", warningGlow:"#ffb83020",
    danger:"#ff4d6a", dangerGlow:"#ff4d6a20",
    cardShadow:"0 4px 24px rgba(0,0,0,0.25)", navBg:"rgba(7,16,46,0.96)",
  },
  light: {
    bg:"#eef4ff", bgGrad:"linear-gradient(160deg,#ddeeff 0%,#f0f6ff 45%)",
    bgCard:"rgba(255,255,255,0.80)", bgCard2:"rgba(255,255,255,0.95)", bgHeader:"rgba(240,246,255,0.95)",
    border:"rgba(37,99,255,0.12)", border2:"rgba(37,99,255,0.07)",
    blue:"#2563ff", blueBright:"#3b7aff", blueLight:"#2563ff", blueDark:"#1040cc",
    blueGlow:"#2563ff25", blueGlow2:"#2563ff10", neon:"#0066ff",
    white:"#060e24", textLight:"#1a2a4a", textMuted:"#5a7aa0", textDim:"#8aaad4",
    success:"#059669", successGlow:"#05966915",
    warning:"#d97706", warningGlow:"#d9770615",
    danger:"#dc2626", dangerGlow:"#dc262615",
    cardShadow:"0 4px 20px rgba(37,99,255,0.08)", navBg:"rgba(255,255,255,0.95)",
  }
};

const makeStyles = (C) => ({
  page:    { fontFamily:"'Roboto',sans-serif", background:C.bgGrad, minHeight:"100vh", color:C.white },
  card:    { background:C.bgCard, border:`1px solid ${C.border}`, borderRadius:18, boxShadow:C.cardShadow, backdropFilter:"blur(12px)" },
  input:   { width:"100%", background:C.bgCard2, border:`1px solid ${C.border}`, borderRadius:12, padding:"12px 14px", color:C.white, fontSize:15, outline:"none", boxSizing:"border-box", fontFamily:"'Roboto',sans-serif", transition:"border-color .2s" },
  btnPri:  { background:`linear-gradient(135deg,${C.blueBright},${C.blueDark})`, color:"#fff", border:"none", borderRadius:12, padding:"12px 20px", fontSize:14, fontWeight:600, cursor:"pointer", fontFamily:"'Roboto',sans-serif", boxShadow:`0 4px 16px ${C.blueGlow}` },
  btnSec:  { background:C.bgCard2, color:C.textMuted, border:`1px solid ${C.border}`, borderRadius:12, padding:"12px 20px", fontSize:14, cursor:"pointer", fontFamily:"'Roboto',sans-serif" },
  btnSm:   { background:C.bgCard, border:`1px solid ${C.border2}`, borderRadius:10, padding:"6px 12px", fontSize:12, color:C.textMuted, cursor:"pointer", fontFamily:"'Roboto',sans-serif" },
  btnWarn: { background:C.warningGlow, border:`1px solid ${C.warning}50`, borderRadius:10, padding:"6px 12px", fontSize:12, color:C.warning, cursor:"pointer", fontFamily:"'Roboto',sans-serif" },
  btnWa:   { background:C.successGlow, border:`1px solid ${C.success}30`, borderRadius:10, padding:"6px 12px", fontSize:12, color:C.success, cursor:"pointer", fontFamily:"'Roboto',sans-serif" },
  overlay: { position:"fixed", inset:0, background:"#00000088", backdropFilter:"blur(8px)", display:"flex", alignItems:"flex-end", justifyContent:"center", zIndex:200, padding:0, pointerEvents:"all" },
});

const STATUS_COLORS = {
  dark:  { ativo:{bg:"#00261a",text:"#00e5a0",border:"#00e5a030"}, expirado:{bg:"#260010",text:"#ff4d6a",border:"#ff4d6a30"} },
  light: { ativo:{bg:"#d1fae5",text:"#059669",border:"#05966930"}, expirado:{bg:"#fee2e2",text:"#dc2626",border:"#dc262630"} },
};

const getStatusSimples = (c) => diffDias(c.vencimento) >= 0 ? "ativo" : "expirado";
const isDueToday = (c) => diffDias(c.vencimento) === 0;
const isDueSoon  = (c) => { const d = diffDias(c.vencimento); return d > 0 && d <= 3; };

// ── WhatsApp ──────────────────────────────────────────────────
function enviarWhatsApp(client, pagamento, tipo = "comprovante") {
  const tel = (client.telefone || "").replace(/\D/g, "");
  if (!tel) { alert("Cliente sem telefone cadastrado!"); return; }

  let msg = "";
  if (tipo === "renovacao") {
    // Pagamento + renovação
    msg = "Seu pagamento foi confirmado e seu acesso renovado. Obrigado!";
  } else if (tipo === "renovacao_simples") {
    // Só renovação (botão Renovar)
    msg = "Seu acesso foi renovado. Obrigado!";
  } else if (tipo === "comprovante") {
    // Só pagamento, sem renovação
    msg = "Seu pagamento foi confirmado. Obrigado!";
  } else {
    // Cobrança
    const diff = diffDias(client.vencimento);
    let quando = "";
    if (diff < 0)        quando = `*dia ${ptDate(client.vencimento)}*`;
    else if (diff === 0) quando = `*hoje*`;
    else if (diff === 1) quando = `*amanhã*`;
    else                 quando = `*em ${diff} dias*`;
    msg = `Olá! Passando para lembrar que o seu vencimento é ${quando}. Vamos renovar?`;
  }
  window.open(`https://wa.me/55${tel}?text=${encodeURIComponent(msg)}`, "_blank");
}

// ── FORM padrão cliente ───────────────────────────────────────
const emptyForm = () => ({
  nome: "", usuario: "", senha: "", servidorId: "", servidorNome: "",
  planoId: "", planoNome: "", periodicidade: "mensal", valor: "",
  telefone: "", vencimento: "",
  isMac: false, mac: "", code: "", appNome: "", obs: ""
});

// ── Login ─────────────────────────────────────────────────────
function Login() {
  const [email,       setEmail]       = useState("");
  const [senha,       setSenha]       = useState("");
  const [lembrar,     setLembrar]     = useState(true);
  const [erro,        setErro]        = useState("");
  const [carregando,  setCarregando]  = useState(false);
  const [resetMode,   setResetMode]   = useState(false);
  const [resetOk,     setResetOk]     = useState(false);

  const C_login = {
    bg: "#060e24", card: "#0c1a3a", border: "#1e3a6e",
    blue: "#2563ff", blueL: "#4d8aff", neon: "#00d4ff",
    white: "#f0f6ff", muted: "#7aa0d4", danger: "#ff4d6a",
    success: "#00e5a0",
  };

  const inputStyle = {
    width: "100%", background: "#081428", border: `1px solid ${C_login.border}`,
    borderRadius: 10, padding: "13px 14px", color: C_login.white, fontSize: 15,
    outline: "none", boxSizing: "border-box", fontFamily: "'Roboto', sans-serif",
  };

  const handleLogin = async (e) => {
    e?.preventDefault();
    if (!email || !senha) { setErro("Preencha e-mail e senha."); return; }
    setCarregando(true); setErro("");
    try {
      await setPersistence(auth, lembrar ? browserLocalPersistence : browserSessionPersistence);
      await signInWithEmailAndPassword(auth, email, senha);
    } catch (err) {
      setErro("E-mail ou senha incorretos.");
      setCarregando(false);
    }
  };

  const handleReset = async (e) => {
    e?.preventDefault();
    if (!email) { setErro("Digite seu e-mail."); return; }
    setCarregando(true); setErro("");
    try {
      await sendPasswordResetEmail(auth, email);
      setResetOk(true);
    } catch {
      setErro("Não foi possível enviar o e-mail. Verifique o endereço.");
    }
    setCarregando(false);
  };

  return (
    <div style={{ fontFamily: "'Roboto', sans-serif", background: C_login.bg, minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
      <link href="https://fonts.googleapis.com/css2?family=Roboto:wght@300;400;500;700;900&family=Inter:wght@600;700;800&display=swap" rel="stylesheet" />

      <div style={{ width: "100%", maxWidth: 380 }}>
        {/* Logo */}
        <div style={{ textAlign: "center", marginBottom: 36 }}>
          <img src="/logo.jpg" alt="Liberty TV" style={{ width: 100, borderRadius: 16, marginBottom: 14, boxShadow: `0 0 30px #2563ff40` }} />
          <div style={{ fontFamily: "'Inter', sans-serif", fontWeight: 800, fontSize: 20, color: C_login.white, letterSpacing: 2 }}>LIBERTY TV</div>
          <div style={{ fontSize: 11, color: C_login.neon, fontStyle: "italic", marginTop: 4 }}>entretenimento, sem limites</div>
        </div>

        {/* Card */}
        <div style={{ background: C_login.card, border: `1px solid ${C_login.border}`, borderRadius: 18, padding: "28px 24px", boxShadow: `0 4px 40px #2563ff20` }}>

          {!resetMode ? (
            <>
              <div style={{ fontWeight: 700, fontSize: 17, color: C_login.white, marginBottom: 22, textAlign: "center" }}>Entrar</div>

              <div style={{ marginBottom: 14 }}>
                <div style={{ fontSize: 11, color: C_login.muted, marginBottom: 5, textTransform: "uppercase", letterSpacing: 1 }}>E-mail</div>
                <input type="email" value={email} onChange={e => setEmail(e.target.value)}
                  onKeyDown={e => e.key === "Enter" && handleLogin()}
                  placeholder="seu@email.com" style={inputStyle} autoComplete="email" />
              </div>

              <div style={{ marginBottom: 20 }}>
                <div style={{ fontSize: 11, color: C_login.muted, marginBottom: 5, textTransform: "uppercase", letterSpacing: 1 }}>Senha</div>
                <input type="password" value={senha} onChange={e => setSenha(e.target.value)}
                  onKeyDown={e => e.key === "Enter" && handleLogin()}
                  placeholder="••••••••" style={inputStyle} autoComplete="current-password" />
              </div>

              {/* Lembrar de mim */}
              <div onClick={() => setLembrar(l => !l)}
                style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 20, cursor: "pointer" }}>
                <div style={{ width: 20, height: 20, borderRadius: 6, border: `2px solid ${lembrar ? C_login.blue : C_login.border}`, background: lembrar ? C_login.blue : "transparent", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, transition: "all .2s" }}>
                  {lembrar && <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3"><polyline points="20 6 9 17 4 12"/></svg>}
                </div>
                <span style={{ fontSize: 13, color: C_login.muted }}>Lembrar de mim</span>
              </div>

              {erro && (
                <div style={{ background: "#26000e", border: `1px solid ${C_login.danger}40`, borderRadius: 8, padding: "10px 14px", marginBottom: 16, fontSize: 13, color: C_login.danger }}>
                  {erro}
                </div>
              )}

              <button onClick={handleLogin} disabled={carregando}
                style={{ width: "100%", background: `linear-gradient(135deg, #4d8aff, #1040cc)`, color: "#fff", border: "none", borderRadius: 10, padding: "14px", fontSize: 15, fontWeight: 700, cursor: "pointer", fontFamily: "'Roboto', sans-serif", boxShadow: `0 2px 20px #2563ff40`, marginBottom: 16 }}>
                {carregando ? "Entrando..." : "Entrar"}
              </button>

              <div style={{ textAlign: "center" }}>
                <button onClick={() => { setResetMode(true); setErro(""); }}
                  style={{ background: "none", border: "none", color: C_login.blueL, fontSize: 13, cursor: "pointer", fontFamily: "'Roboto', sans-serif" }}>
                  Esqueci minha senha
                </button>
              </div>
            </>
          ) : (
            <>
              <div style={{ fontWeight: 700, fontSize: 17, color: C_login.white, marginBottom: 8, textAlign: "center" }}>Recuperar senha</div>
              <div style={{ fontSize: 13, color: C_login.muted, marginBottom: 22, textAlign: "center" }}>
                Digite seu e-mail e enviaremos um link de recuperação.
              </div>

              {resetOk ? (
                <div style={{ background: "#00261a", border: `1px solid ${C_login.success}40`, borderRadius: 10, padding: "16px", textAlign: "center", marginBottom: 20 }}>
                  <div style={{ fontSize: 28, marginBottom: 8 }}>✅</div>
                  <div style={{ fontWeight: 600, color: C_login.success, marginBottom: 4 }}>E-mail enviado!</div>
                  <div style={{ fontSize: 13, color: C_login.muted }}>Verifique sua caixa de entrada.</div>
                </div>
              ) : (
                <>
                  <div style={{ marginBottom: 16 }}>
                    <div style={{ fontSize: 11, color: C_login.muted, marginBottom: 5, textTransform: "uppercase", letterSpacing: 1 }}>E-mail</div>
                    <input type="email" value={email} onChange={e => setEmail(e.target.value)}
                      placeholder="seu@email.com" style={inputStyle} />
                  </div>

                  {erro && (
                    <div style={{ background: "#26000e", border: `1px solid ${C_login.danger}40`, borderRadius: 8, padding: "10px 14px", marginBottom: 16, fontSize: 13, color: C_login.danger }}>
                      {erro}
                    </div>
                  )}

                  <button onClick={handleReset} disabled={carregando}
                    style={{ width: "100%", background: `linear-gradient(135deg, #4d8aff, #1040cc)`, color: "#fff", border: "none", borderRadius: 10, padding: "14px", fontSize: 15, fontWeight: 700, cursor: "pointer", fontFamily: "'Roboto', sans-serif", marginBottom: 16 }}>
                    {carregando ? "Enviando..." : "Enviar link de recuperação"}
                  </button>
                </>
              )}

              <div style={{ textAlign: "center" }}>
                <button onClick={() => { setResetMode(false); setResetOk(false); setErro(""); }}
                  style={{ background: "none", border: "none", color: C_login.muted, fontSize: 13, cursor: "pointer", fontFamily: "'Roboto', sans-serif" }}>
                  ← Voltar ao login
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// Tema atual (atribuído a cada render do App; usado pelos componentes abaixo)
let C = THEMES.dark;
let S = makeStyles(C);

// ── Componentes fora do App (evita remount a cada render) ────
const Label = ({ children }) => (
  <label style={{ fontSize: 11, fontWeight: 500, color: C.textMuted, display: "block", marginBottom: 5, textTransform: "uppercase", letterSpacing: 1 }}>{children}</label>
);

const BottomSheet = ({ children, onClose }) => (
  <div style={S.overlay}>
    <div style={{
      ...S.card, width: "100%", maxWidth: 560, borderRadius: "20px 20px 0 0",
      padding: "8px 0 0", maxHeight: "93vh", overflowY: "auto",
      animation: "slideUp 0.25s ease"
    }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "8px 16px 12px" }}>
        <div style={{ width: 40, height: 4, background: C.border, borderRadius: 2 }} />
        <button onClick={onClose} style={{ background: C.bgCard2, border: `1px solid ${C.border}`, borderRadius: "50%", width: 30, height: 30, color: C.textMuted, cursor: "pointer", fontSize: 18, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>×</button>
      </div>
      <div style={{ padding: "0 20px 36px" }}>{children}</div>
    </div>
  </div>
);

// ════════════════════════════════════════════════════════════════
export default function App() {
  const [clients,       setClients]       = useState([]);
  const [servidores,    setServidores]    = useState([]);
  const [despesas,      setDespesas]      = useState([]);
  const [loading,       setLoading]       = useState(true);
  const [user,          setUser]          = useState(undefined);
  const [theme,         setTheme]         = useState(() => localStorage.getItem("ltv-theme") || "dark");

  C = THEMES[theme];
  S = makeStyles(C);
  const STATUS = STATUS_COLORS[theme]; // undefined = verificando, null = deslogado
  const [view,          setView]          = useState("dashboard");
  const [search,        setSearch]        = useState("");
  const [filterStatus,    setFilterStatus]    = useState("todos");
  const [filterCriteria,  setFilterCriteria]  = useState("status");
  const [filterServidor,  setFilterServidor]  = useState("todos");
  const [sortOrder,       setSortOrder]       = useState("vencimento");
  const [showForm,      setShowForm]      = useState(false);
  const [editingClient, setEditingClient] = useState(null);
  const [selectedId,    setSelectedId]    = useState(null);
  const [payModal,      setPayModal]      = useState(null);
  const [showPass,      setShowPass]      = useState({});
  const [saving,        setSaving]        = useState(false);
  const [lastPay,       setLastPay]       = useState(null);
  const [form,          setForm]          = useState(emptyForm());
  const [payForm,       setPayForm]       = useState({ valor: "", data: todayISO(), obs: "" });

  // Servidores form
  const [showServForm,  setShowServForm]  = useState(false);
  const [editingServ,   setEditingServ]   = useState(null);
  const [servForm,      setServForm]      = useState({ nome: "", creditoValor: "", planos: [] });
  const [newPlano,      setNewPlano]      = useState({ nome: "", valor: "", periodicidade: "mensal" });
  const [renovModal,    setRenovModal]    = useState(null);
  const [renovacaoOk,   setRenovacaoOk]  = useState(null);
  const [confiancaModal, setConfiancaModal] = useState(null); // { client, novoVenc } // client que acabou de renovar
  const [showDespForm,  setShowDespForm]  = useState(false);
  const [despForm,      setDespForm]      = useState({ nome: "", valor: "", tipo: "fixa", mes: "" }); // { client, novoVenc }

  const [isMobile, setIsMobile] = useState(() => typeof window !== "undefined" ? window.innerWidth < 640 : true);
  useEffect(() => {
    const handler = () => setIsMobile(window.innerWidth < 640);
    window.addEventListener("resize", handler);
    return () => window.removeEventListener("resize", handler);
  }, []);

  // ── Firebase ─────────────────────────────────────────────
  useEffect(() => {
    // Auth listener
    const unsubAuth = onAuthStateChanged(auth, u => setUser(u || null));
    return unsubAuth;
  }, []);

  useEffect(() => {
    if (!user) return;
    const q1 = query(collection(db, "clientes"),   orderBy("nome"));
    const q2 = query(collection(db, "servidores"), orderBy("nome"));
    const q3 = query(collection(db, "despesas"),   orderBy("criadoEm"));
    const u1 = onSnapshot(q1, s => { setClients(s.docs.map(d => ({ id: d.id, ...d.data() }))); setLoading(false); });
    const u2 = onSnapshot(q2, s => setServidores(s.docs.map(d => ({ id: d.id, ...d.data() }))));
    const u3 = onSnapshot(q3, s => setDespesas(s.docs.map(d => ({ id: d.id, ...d.data() }))));
    return () => { u1(); u2(); u3(); };
  }, [user]);

  // ── computed ──────────────────────────────────────────────
  const mesAtual = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}`;
  };

  const toggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    localStorage.setItem("ltv-theme", next);
  };

  const ativos        = clients.filter(c => c.ativo !== false);
  const dueToday      = ativos.filter(isDueToday);
  const dueSoon       = ativos.filter(isDueSoon);
  const totalAtivo    = ativos.filter(c => getStatusSimples(c) === "ativo").length;
  const totalExpirado = ativos.filter(c => getStatusSimples(c) === "expirado").length;
  const totalPendente = dueToday.length + dueSoon.length;
  const receitaTotal  = ativos.reduce((s, c) => s + valorMensal(Number(c.valor || 0), c.periodicidade), 0);
  const alertCount    = dueToday.length + dueSoon.length + totalExpirado;

  // Recebido no mês = pagamentos registrados neste mês
  const mes = mesAtual();
  const recebidoMes = ativos.reduce((sum, c) => {
    const pags = (c.pagamentos || []).filter(p => p.data && p.data.startsWith(mes));
    return sum + pags.reduce((s, p) => s + Number(p.valor || 0), 0);
  }, 0);

  // Despesas do mês
  const despesasFixasMes   = despesas.filter(d => d.tipo === "fixa").reduce((s, d) => s + Number(d.valor || 0), 0);
  const despesasAvulsasMes = despesas.filter(d => d.tipo === "avulsa" && d.mes === mes).reduce((s, d) => s + Number(d.valor || 0), 0);
  // Créditos: despesas do tipo "credito" registradas este mês (geradas automaticamente na renovação)
  const creditosMes = despesas.filter(d => d.tipo === "credito" && d.mes === mes).reduce((s, d) => s + Number(d.valor || 0), 0);
  const totalDespesas = despesasFixasMes + despesasAvulsasMes + creditosMes;
  const saldoMes      = recebidoMes - totalDespesas;

  const filtered = clients
    .filter(c => {
      const ms = (c.nome + c.usuario + (c.servidorNome || "")).toLowerCase().includes(search.toLowerCase());
      const fs = filterCriteria === "status"
        ? filterStatus === "todos" || getStatusSimples(c) === filterStatus
        : filterServidor === "todos" || c.servidorId === filterServidor;
      return ms && fs;
    })
    .sort((a, b) => {
      if (sortOrder === "alfabetico") return a.nome.localeCompare(b.nome, "pt-BR");
      const sa = getStatusSimples(a), sb = getStatusSimples(b);
      if (sa === "expirado" && sb !== "expirado") return -1;
      if (sb === "expirado" && sa !== "expirado") return 1;
      return new Date(a.vencimento) - new Date(b.vencimento);
    });

  // ── cliente CRUD ──────────────────────────────────────────
  const openForm = (client = null) => {
    setEditingClient(client);
    if (client) {
      setForm({
        nome: client.nome || "", usuario: client.usuario || "", senha: client.senha || "",
        servidorId: client.servidorId || "", servidorNome: client.servidorNome || "",
        planoId: client.planoId || "", planoNome: client.planoNome || "",
        periodicidade: client.periodicidade || "mensal",
        valor: client.valor ? maskValor(String(Math.round(client.valor * 100))) : "",
        telefone: client.telefone || "", vencimento: client.vencimento || "",
        isMac: client.isMac || false, mac: client.mac || "", code: client.code || "",
        appNome: client.appNome || "", obs: client.obs || ""
      });
    } else {
      setForm(emptyForm());
    }
    setShowForm(true);
  };

  const saveForm = async () => {
    if (!form.nome || !form.usuario || !form.vencimento) return;
    setSaving(true);
    const data = {
      ...form,
      valor: unMaskValor(form.valor),
      telefone: form.telefone.replace(/\D/g, ""),
    };
    if (editingClient) await updateDoc(doc(db, "clientes", editingClient.id), data);
    else await addDoc(collection(db, "clientes"), { ...data, pagamentos: [], ativo: true, criadoEm: todayISO() });
    setSaving(false);
    setShowForm(false);
  };

  const registrarPagamento = async () => {
    if (!payForm.valor || !payForm.data) return;
    setSaving(true);
    const c    = clients.find(x => x.id === payModal.id);
    const dias = perioDias(c.periodicidade || "mensal");

    // Ciclo que este pagamento cobre
    const cicloFim    = payForm.cicloFim    || c.vencimento;
    const cicloInicio = payForm.cicloInicio || addDias(cicloFim, -dias);

    const novo = {
      valor: unMaskValor(payForm.valor),
      data:  payForm.data,
      obs:   payForm.obs,
      cicloInicio,
      cicloFim,
    };

    let novoVenc = c.vencimento;
    let renovado = false;

    if (payForm.renovar) {
      const diff = diffDias(c.vencimento);
      // Usa data editada pelo usuário se disponível
      if (payForm.novoVenc) {
        novoVenc = payForm.novoVenc;
      } else if (diff <= 0) {
        novoVenc = addDias(payForm.data, dias);
      } else {
        novoVenc = addDias(c.vencimento, dias);
      }
      renovado = true;
    }

    await updateDoc(doc(db, "clientes", payModal.id), {
      pagamentos: [...(c.pagamentos || []), novo],
      vencimento: novoVenc,
    });

    // Se renovou, registra despesa de crédito automaticamente
    if (renovado) {
      const serv = servidores.find(s => s.id === c.servidorId);
      if (serv?.creditoValor) {
        await addDoc(collection(db, "despesas"), {
          nome: `Crédito — ${c.nome} (${serv.nome})`,
          valor: Number(serv.creditoValor),
          tipo: "credito",
          mes: mesAtual(),
          obs: `Renovação em ${payForm.data}`,
          criadoEm: todayISO(),
        });
      }
    }
    setSaving(false);
    setLastPay({ client: { ...c, vencimento: novoVenc }, pagamento: novo, renovado });
    setPayModal(null);
    setPayForm({ valor: "", data: todayISO(), obs: "", renovar: false, cicloInicio: "", cicloFim: "" });
  };

  // Abre modal de renovação com data pré-calculada mas editável
  const confirmarRenovacao = (c) => {
    const diff     = diffDias(c.vencimento);
    const dias     = perioDias(c.periodicidade || "mensal");
    const base     = diff <= 0 ? todayISO() : c.vencimento;
    const novoVenc = addDias(base, dias);
    setRenovModal({ client: c, novoVenc });
  };

  // Executa a renovação e registra a despesa de crédito automaticamente
  const executarRenovacao = async () => {
    if (!renovModal) return;
    setSaving(true);
    const c = renovModal.client;
    await updateDoc(doc(db, "clientes", c.id), { vencimento: renovModal.novoVenc });
    const serv = servidores.find(s => s.id === c.servidorId);
    if (serv?.creditoValor) {
      await addDoc(collection(db, "despesas"), {
        nome: `Crédito — ${c.nome} (${serv.nome})`,
        valor: Number(serv.creditoValor),
        tipo: "credito",
        mes: mesAtual(),
        obs: `Renovação em ${todayISO()}`,
        criadoEm: todayISO(),
      });
    }
    setSaving(false);
    setRenovModal(null);
    setRenovacaoOk({ ...c, vencimento: renovModal.novoVenc });
  };

  const desfazerPagamento = async (id) => {
    const c = clients.find(x => x.id === id);
    const pags = [...(c.pagamentos || [])]; pags.pop();
    await updateDoc(doc(db, "clientes", id), { pagamentos: pags });
  };
  const toggleAtivo  = async (id, ativo) => updateDoc(doc(db, "clientes", id), { ativo: !ativo });
  const deleteClient = async (id) => { if (window.confirm("Remover cliente?")) await deleteDoc(doc(db, "clientes", id)); };
  const openPay = (c) => {
    setPayModal(c);
    const dias        = perioDias(c.periodicidade || "mensal");
    const cicloFim    = c.vencimento || todayISO();
    const cicloInicio = addDias(cicloFim, -dias);
    setPayForm({
      valor: c.valor ? maskValor(String(Math.round(c.valor * 100))) : "",
      data: todayISO(), obs: "", renovar: false, novoVenc: "", cicloInicio, cicloFim
    });
  };

  // ── servidor CRUD ─────────────────────────────────────────
  const openServForm = (serv = null) => {
    setEditingServ(serv);
    setServForm(serv
      ? { nome: serv.nome, creditoValor: serv.creditoValor ? maskValor(String(Math.round(serv.creditoValor * 100))) : "", planos: serv.planos || [] }
      : { nome: "", creditoValor: "", planos: [] }
    );
    setNewPlano({ nome: "", valor: "", periodicidade: "mensal" });
    setShowServForm(true);
  };

  const addPlano = () => {
    if (!newPlano.nome) return;
    setServForm(f => ({ ...f, planos: [...f.planos, { id: Date.now().toString(), nome: newPlano.nome, valor: unMaskValor(newPlano.valor), periodicidade: newPlano.periodicidade || "mensal" }] }));
    setNewPlano({ nome: "", valor: "", periodicidade: "mensal" });
  };

  const removePlano = (id) => setServForm(f => ({ ...f, planos: f.planos.filter(p => p.id !== id) }));

  const saveServForm = async () => {
    if (!servForm.nome) return;
    setSaving(true);
    const data = { nome: servForm.nome, creditoValor: unMaskValor(servForm.creditoValor), planos: servForm.planos };
    if (editingServ) await updateDoc(doc(db, "servidores", editingServ.id), data);
    else await addDoc(collection(db, "servidores"), data);
    setSaving(false);
    setShowServForm(false);
  };

  const deleteServ = async (id) => { if (window.confirm("Remover servidor?")) await deleteDoc(doc(db, "servidores", id)); };

  // ── quando muda servidor no form cliente ──────────────────
  const handleServChange = (servId) => {
    const serv = servidores.find(s => s.id === servId);
    setForm(f => ({ ...f, servidorId: servId, servidorNome: serv?.nome || "", planoId: "", planoNome: "", valor: "" }));
  };

  const handlePlanoChange = (planoId) => {
    const serv  = servidores.find(s => s.id === form.servidorId);
    const plano = serv?.planos?.find(p => p.id === planoId);
    setForm(f => ({
      ...f, planoId, planoNome: plano?.nome || "",
      periodicidade: plano?.periodicidade || "mensal",
      valor: plano?.valor ? maskValor(String(Math.round(plano.valor * 100))) : f.valor
    }));
  };

  // Verificando autenticação
  if (user === undefined) return (
    <div style={{ background: "#060e24", minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center" }}>
      <div style={{ width: 24, height: 24, border: "3px solid #4d8aff", borderTopColor: "transparent", borderRadius: "50%", animation: "spin 0.8s linear infinite" }} />
      <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
    </div>
  );

  // Não autenticado → tela de login
  if (!user) return <Login />;

  if (loading) return (
    <div style={{ ...S.page, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 20, minHeight: "100vh" }}>
      <img src="/logo.jpg" alt="Liberty TV" style={{ width: 140, borderRadius: 16 }} />
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <div style={{ width: 18, height: 18, border: `2px solid ${C.blueLight}`, borderTopColor: "transparent", borderRadius: "50%", animation: "spin 0.8s linear infinite" }} />
        <span style={{ color: C.textMuted, fontSize: 14 }}>Carregando...</span>
      </div>
      <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
    </div>
  );



  // Renovar em confiança — +3 dias a partir de hoje, sem crédito
  const openConfianca = (c) => {
    setConfiancaModal({ client: c, novoVenc: addDias(todayISO(), 3) });
  };

  const executarConfianca = async () => {
    if (!confiancaModal) return;
    setSaving(true);
    await updateDoc(doc(db, "clientes", confiancaModal.client.id), { vencimento: confiancaModal.novoVenc });
    setSaving(false);
    setConfiancaModal(null);
  };

  const saveDespesa = async () => {
    if (!despForm.nome || !despForm.valor) return;
    setSaving(true);
    await addDoc(collection(db, "despesas"), {
      ...despForm,
      valor: unMaskValor(despForm.valor),
      mes: despForm.tipo === "avulsa" ? despForm.mes || mesAtual() : "",
      criadoEm: todayISO(),
    });
    setSaving(false);
    setShowDespForm(false);
    setDespForm({ nome: "", valor: "", tipo: "fixa", mes: "" });
  };

  const baixarBackupMovimentacao = () => {
    const esc = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const linhas = [["Tipo","Cliente/Descrição","Valor","Data/Mês","Obs"]];
    clients.forEach(c => (c.pagamentos || []).forEach(p => linhas.push(["Pagamento", c.nome, p.valor, p.data, p.obs || ""])));
    despesas.forEach(d => linhas.push(["Despesa " + d.tipo, d.nome, d.valor, d.mes || "", ""]));
    const csv = "\uFEFF" + linhas.map(l => l.map(esc).join(";")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    a.download = `backup-movimentacao-${todayISO()}.csv`;
    a.click();
  };

  const limparMovimentacao = async () => {
    if (!window.confirm("Isso apaga TODOS os pagamentos e TODAS as despesas (créditos, fixas e avulsas). Clientes e servidores serão mantidos. Continuar?")) return;
    if (window.prompt("Para confirmar, digite APAGAR:") !== "APAGAR") { alert("Cancelado."); return; }
    try {
      for (const c of clients) if ((c.pagamentos || []).length) await updateDoc(doc(db, "clientes", c.id), { pagamentos: [] });
      for (const d of despesas) await deleteDoc(doc(db, "despesas", d.id));
      alert("Movimentação apagada. Clientes e servidores foram mantidos.");
    } catch (e) { alert("Erro ao apagar: " + e.message); }
  };

  const deleteDespesa = async (id) => {
    if (window.confirm("Remover despesa?")) await deleteDoc(doc(db, "despesas", id));
  };

  const navItems = [
    { key: "dashboard",  icon: "📊", label: "Dashboard" },
    { key: "clientes",   icon: "👥", label: "Clientes" },
    { key: "alertas",    icon: "🔔", label: `Alertas${alertCount > 0 ? ` (${alertCount})` : ""}` },
    { key: "financeiro", icon: "💰", label: "Financeiro" },
    { key: "servidores", icon: "🖥️", label: "Servidores" },
  ];

  return (
    <div style={S.page}>
      <link href="https://fonts.googleapis.com/css2?family=Roboto:wght@300;400;500;700;900&display=swap" rel="stylesheet" />
      <style>{`
        *{margin:0;padding:0;box-sizing:border-box}
        body{background:${C.bg};overscroll-behavior:none}
        input[type=date]::-webkit-calendar-picker-indicator{filter:invert(0.5) sepia(1) saturate(2) hue-rotate(190deg)}
        ::-webkit-scrollbar{width:4px}::-webkit-scrollbar-track{background:${C.bg}}
        ::-webkit-scrollbar-thumb{background:${C.border};border-radius:3px}
        @keyframes fadeIn{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:translateY(0)}}
        @keyframes slideUp{from{transform:translateY(100%)}to{transform:translateY(0)}}
        @keyframes spin{to{transform:rotate(360deg)}}
        .fin{animation:fadeIn 0.2s ease both}
        select option{background:${C.bgCard2};color:${C.white}}
        input::placeholder{color:${C.textDim}}
        button:active{opacity:0.8;transform:scale(0.97)}
        input:focus{border-color:${C.blueBright}!important;box-shadow:0 0 0 2px ${C.blueGlow}}
        /* desktop */
        @media(min-width:640px){
          .bottom-nav{display:none!important}
          .fab{bottom:24px!important}
          .main-content{padding-bottom:24px!important}
        }
        @media(max-width:639px){
          .top-nav{display:none!important}
        }
      `}</style>

      {/* ══ HEADER ══ */}
      <header style={{ background: C.bgHeader, borderBottom: `1px solid ${C.border}`, padding: "0 16px", position: "sticky", top: 0, zIndex: 50, boxShadow: `0 1px 20px ${C.blueGlow}` }}>
        <div style={{ maxWidth: 1100, margin: "0 auto", display: "flex", alignItems: "center", justifyContent: "space-between", height: 60 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <img src="/logo.jpg" alt="Liberty TV" style={{ height: 40, borderRadius: 8, objectFit: "cover", boxShadow: `0 0 12px ${C.blueGlow}` }} />
            <div style={{ borderLeft: `1px solid ${C.border}`, paddingLeft: 10 }}>
              <div style={{ fontWeight: 800, fontSize: 13, color: C.white, letterSpacing: 1.5, fontFamily: "'Inter', sans-serif" }}>LIBERTY TV</div>
              <div style={{ fontSize: 9, color: C.neon, fontStyle: "italic", letterSpacing: 0.5 }}>entretenimento, sem limites</div>
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            {/* Top nav — só desktop */}
            {!isMobile && (
              <nav style={{ display: "flex", gap: 4 }}>
                {navItems.map(t => (
                  <button key={t.key} onClick={() => setView(t.key)} style={{
                    padding: "7px 14px", borderRadius: 8, border: view === t.key ? `1px solid ${C.blueBright}50` : "1px solid transparent",
                    cursor: "pointer", fontSize: 12, fontWeight: view === t.key ? 700 : 400,
                    background: view === t.key ? `linear-gradient(135deg,${C.blueBright}30,${C.blueDark}20)` : "transparent",
                    color: view === t.key ? C.blueBright : C.textMuted,
                    fontFamily: "'Roboto',sans-serif", transition: "all .15s",
                    boxShadow: view === t.key ? `0 0 12px ${C.blueGlow}` : "none"
                  }}>{t.icon} {t.label}</button>
                ))}
              </nav>
            )}
            {/* Theme toggle */}
            <button onClick={toggleTheme} title={theme === "dark" ? "Modo claro" : "Modo escuro"}
              style={{ background: C.bgCard, border: `1px solid ${C.border2}`, borderRadius: 8, padding: "7px 10px", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 16 }}>
              {theme === "dark" ? "☀️" : "🌙"}
            </button>
            {/* Logout */}
            <button onClick={() => signOut(auth)} title="Sair"
              style={{ background: C.bgCard2, border: `1px solid ${C.border2}`, borderRadius: 8, padding: "7px 10px", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={C.textMuted} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>
                <polyline points="16 17 21 12 16 7"/>
                <line x1="21" y1="12" x2="9" y2="12"/>
              </svg>
            </button>
          </div>
        </div>
      </header>

      {/* ══ MAIN ══ */}
      <main style={{ maxWidth: 1100, margin: "0 auto", padding: isMobile ? "20px 16px 90px" : "20px 16px 24px" }}>

        {/* ══ DASHBOARD ══ */}
        {view === "dashboard" && (
          <div className="fin">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 18 }}>
              <h2 style={{ fontSize: 19, fontWeight: 700 }}>VISÃO GERAL</h2>
              <span style={{ fontSize: 11, color: C.textMuted }}>{new Date().toLocaleDateString("pt-BR", { day: "numeric", month: "short", year: "numeric" })}</span>
            </div>

            {/* Seção Clientes */}
            <div style={{ fontSize: 10, fontWeight: 700, color: C.textDim, marginBottom: 8, textTransform: "uppercase", letterSpacing: 1.5 }}>👥 Clientes</div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 8, marginBottom: 16 }}>
              {[
                { label: "Total",     value: ativos.length, color: C.blueLight },
                { label: "Ativos",    value: totalAtivo,    color: C.success },
                { label: "Expirados", value: totalExpirado, color: C.danger },
              ].map(card => (
                <div key={card.label} style={{ ...S.card, padding: "14px 12px", borderLeft: `3px solid ${card.color}` }}>
                  <div style={{ fontSize: 24, fontWeight: 900, color: card.color, lineHeight: 1 }}>{card.value}</div>
                  <div style={{ fontSize: 11, color: C.textDim, marginTop: 6 }}>{card.label}</div>
                </div>
              ))}
            </div>

            {/* Seção Financeiro */}
            <div style={{ fontSize: 10, fontWeight: 700, color: C.textDim, marginBottom: 8, textTransform: "uppercase", letterSpacing: 1.5 }}>💰 Financeiro — {new Date().toLocaleDateString("pt-BR", { month: "short", year: "numeric" })}</div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 8, marginBottom: 18 }}>
              {[
                { label: "Saldo",    value: fmt(saldoMes),      color: C.blueLight },
                { label: "Recebido", value: fmt(recebidoMes),   color: C.success },
                { label: "Despesas", value: fmt(totalDespesas), color: C.danger },
              ].map(card => (
                <div key={card.label} style={{ ...S.card, padding: "14px 12px", borderLeft: `3px solid ${card.color}` }}>
                  <div style={{ fontSize: 24, fontWeight: 900, color: card.color, lineHeight: 1, fontSize: "clamp(12px, 3.5vw, 20px)" }}>{card.value}</div>
                  <div style={{ fontSize: 11, color: C.textDim, marginTop: 6 }}>{card.label}</div>
                </div>
              ))}
            </div>

            {/* Bloco único de alertas */}
            {(() => {
              const vencendoHoje   = ativos.filter(c => diffDias(c.vencimento) === 0);
              const vencendoAmanha = ativos.filter(c => diffDias(c.vencimento) === 1);
              const expirados      = ativos.filter(c => getStatusSimples(c) === "expirado");
              const totalAlertas   = vencendoHoje.length + vencendoAmanha.length + expirados.length;

              if (totalAlertas === 0) return (
                <div style={{ ...S.card, padding: "20px 16px", textAlign: "center" }}>
                  <div style={{ fontSize: 32, marginBottom: 8 }}>🎉</div>
                  <div style={{ fontWeight: 600, fontSize: 15, color: C.white }}>Tudo em dia!</div>
                  <div style={{ fontSize: 13, color: C.textMuted, marginTop: 4 }}>Nenhum vencimento para hoje ou amanhã</div>
                </div>
              );

              const lista = [
                ...vencendoHoje.map(c   => ({ ...c, _tag: "hoje" })),
                ...vencendoAmanha.map(c => ({ ...c, _tag: "amanha" })),
                ...expirados.map(c      => ({ ...c, _tag: "expirado" })),
              ];

              return (
                <div style={{ ...S.card, borderColor: expirados.length > 0 ? `${C.danger}60` : `${C.warning}60`, overflow: "hidden" }}>
                  <div style={{ background: expirados.length > 0 ? `${C.danger}15` : `${C.warning}15`, padding: "14px 16px", borderBottom: `1px solid ${C.border2}` }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <div>
                        <div style={{ fontWeight: 700, fontSize: 14, color: expirados.length > 0 ? C.danger : C.warning }}>
                          {expirados.length > 0 ? "⚠ Atenção necessária" : "🔔 Vencimentos próximos"}
                        </div>
                        <div style={{ fontSize: 12, color: C.textMuted, marginTop: 3 }}>
                          {[
                            vencendoHoje.length   > 0 && `${vencendoHoje.length} vence(m) hoje`,
                            vencendoAmanha.length > 0 && `${vencendoAmanha.length} vence(m) amanhã`,
                            expirados.length      > 0 && `${expirados.length} expirado(s)`,
                          ].filter(Boolean).join(" · ")}
                        </div>
                      </div>
                      <button onClick={() => setView("alertas")} style={{ ...S.btnPri, padding: "8px 14px", fontSize: 12, flexShrink: 0 }}>
                        Ver alertas
                      </button>
                    </div>
                  </div>
                  <div style={{ padding: "10px 16px 14px" }}>
                    {lista.slice(0, 4).map(c => {
                      const ultimoPgto = (c.pagamentos || []).slice(-1)[0];
                      return (
                        <div key={c.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "8px 0", borderBottom: `1px solid ${C.border2}` }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                            <div style={{ width: 34, height: 34, borderRadius: "50%", background: `${C.blue}25`, border: `1px solid ${C.blue}40`, display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700, color: C.white, fontSize: 14, flexShrink: 0 }}>{initial(c.nome)}</div>
                            <div>
                              <div style={{ fontWeight: 500, fontSize: 14 }}>{c.nome}</div>
                              <div style={{ fontSize: 11, color: c._tag === "expirado" ? C.danger : c._tag === "hoje" ? C.warning : C.textMuted }}>
                                {c._tag === "expirado" ? `Expirado em ${ptDate(c.vencimento)}` :
                                 c._tag === "hoje"     ? "Vence hoje" : "Vence amanhã"}
                                {ultimoPgto ? ` · Último pgto: ${ptDate(ultimoPgto.data)}` : ""}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                    {totalAlertas > 4 && (
                      <div style={{ fontSize: 12, color: C.textMuted, textAlign: "center", paddingTop: 10 }}>
                        +{totalAlertas - 4} mais na aba Alertas
                      </div>
                    )}
                  </div>
                </div>
              );
            })()}
          </div>
        )}

        {/* ══ CLIENTES ══ */}
        {view === "clientes" && (
          <div className="fin">
            <h2 style={{ fontSize: 19, fontWeight: 700, marginBottom: 16 }}>Clientes</h2>

            {/* Busca */}
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Buscar cliente..." style={{ ...S.input, marginBottom: 12 }} />

            {/* Filtros em 2 etapas */}
            <div style={{ marginBottom: 16 }}>
              {/* Etapa 1 — critério */}
              <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
                {[
                  { key: "status",    label: "Status" },
                  { key: "servidor",  label: "Servidor" },
                ].map(cr => (
                  <button key={cr.key} onClick={() => { setFilterCriteria(cr.key); setFilterStatus("todos"); setFilterServidor("todos"); }}
                    style={{ padding: "7px 16px", borderRadius: 8, border: `1px solid ${filterCriteria === cr.key ? C.blue : C.border2}`, background: filterCriteria === cr.key ? `${C.blue}25` : C.bgCard2, color: filterCriteria === cr.key ? C.blueLight : C.textMuted, fontSize: 13, fontWeight: filterCriteria === cr.key ? 600 : 400, cursor: "pointer", fontFamily: "'Roboto',sans-serif" }}>
                    {cr.label}
                  </button>
                ))}
              </div>

              {/* Etapa 2 — opções do critério */}
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {filterCriteria === "status" && (
                  <>
                    {[
                      { key: "todos",    label: "Todos" },
                      { key: "ativo",    label: "Ativos" },
                      { key: "expirado", label: "Expirados" },
                    ].map(op => (
                      <button key={op.key} onClick={() => setFilterStatus(op.key)}
                        style={{ padding: "6px 14px", borderRadius: 20, border: `1px solid ${filterStatus === op.key ? C.blue : C.border2}`, background: filterStatus === op.key ? C.blue : C.bgCard2, color: filterStatus === op.key ? "#fff" : C.textMuted, fontSize: 12, fontWeight: 500, cursor: "pointer", fontFamily: "'Roboto',sans-serif" }}>
                        {op.label}
                      </button>
                    ))}
                  </>
                )}
                {filterCriteria === "servidor" && (
                  <>
                    <button onClick={() => setFilterServidor("todos")}
                      style={{ padding: "6px 14px", borderRadius: 20, border: `1px solid ${filterServidor === "todos" ? C.blue : C.border2}`, background: filterServidor === "todos" ? C.blue : C.bgCard2, color: filterServidor === "todos" ? "#fff" : C.textMuted, fontSize: 12, fontWeight: 500, cursor: "pointer", fontFamily: "'Roboto',sans-serif" }}>
                      Todos
                    </button>
                    {servidores.map(s => (
                      <button key={s.id} onClick={() => setFilterServidor(s.id)}
                        style={{ padding: "6px 14px", borderRadius: 20, border: `1px solid ${filterServidor === s.id ? C.blue : C.border2}`, background: filterServidor === s.id ? C.blue : C.bgCard2, color: filterServidor === s.id ? "#fff" : C.textMuted, fontSize: 12, fontWeight: 500, cursor: "pointer", fontFamily: "'Roboto',sans-serif" }}>
                        {s.nome}
                      </button>
                    ))}
                  </>
                )}
              </div>
            </div>

              {/* Ordenação */}
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 14 }}>
                <span style={{ fontSize: 11, color: C.textDim, textTransform: "uppercase", letterSpacing: 1 }}>Ordenar:</span>
                {[
                  { key: "vencimento", label: "Por vencimento" },
                  { key: "alfabetico", label: "A → Z" },
                ].map(op => (
                  <button key={op.key} onClick={() => setSortOrder(op.key)}
                    style={{ padding: "6px 14px", borderRadius: 20, border: `1px solid ${sortOrder === op.key ? C.blue : C.border2}`, background: sortOrder === op.key ? C.blue : C.bgCard2, color: sortOrder === op.key ? "#fff" : C.textMuted, fontSize: 12, fontWeight: 500, cursor: "pointer", fontFamily: "'Roboto',sans-serif" }}>
                    {op.label}
                  </button>
                ))}
              </div>

            {filtered.length === 0 && <div style={{ color: C.textDim, padding: "30px 0", textAlign: "center" }}>Nenhum cliente encontrado</div>}

            {filtered.map(c => {
              const st   = getStatusSimples(c);
              const sc   = STATUS[st] || STATUS.ativo;
              const last = (c.pagamentos || []).slice(-1)[0];
              const exp  = selectedId === c.id;
              return (
                <div key={c.id} style={{ ...S.card, marginBottom: 10, opacity: c.ativo === false ? 0.45 : 1, borderLeft: `3px solid ${sc.text}60`, overflow: "hidden" }}>
                  <div style={{ padding: "14px 16px", cursor: "pointer" }} onClick={() => setSelectedId(exp ? null : c.id)}>
                    <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                      <div style={{ width: 44, height: 44, borderRadius: "50%", background: `${C.blue}25`, border: `1px solid ${C.blue}50`, display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700, color: C.white, fontSize: 18, flexShrink: 0 }}>{initial(c.nome)}</div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                          <div style={{ fontWeight: 500, fontSize: 15, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.nome}</div>
                          <span style={{ background: sc.bg, color: sc.text, border: `1px solid ${sc.border}`, padding: "3px 10px", borderRadius: 20, fontSize: 11, fontWeight: 500, flexShrink: 0 }}>{sc.label}</span>
                        </div>
                        <div style={{ fontSize: 12, color: C.textMuted, marginTop: 2 }}>@{c.usuario} · Vence {ptDate(c.vencimento)} · {fmt(c.valor)}</div>
                        {c.servidorNome && <div style={{ fontSize: 11, color: C.textDim, marginTop: 1 }}>{c.servidorNome}{c.planoNome ? ` · ${c.planoNome}` : ""}</div>}
                        {last && <div style={{ fontSize: 11, color: C.textDim, marginTop: 1 }}>Último pagamento: {ptDate(last.data)}</div>}
                      </div>
                      <div style={{ color: C.textDim, fontSize: 14, flexShrink: 0 }}>{exp ? "▲" : "▼"}</div>
                    </div>
                  </div>

                  {/* Ações */}
                  <div style={{ padding: "0 16px 14px", display: "flex", gap: 8, flexWrap: "wrap" }}>

                    {/* Registrar pagamento — sempre visível */}
                    <button onClick={() => openPay(c)} style={{ ...S.btnPri, padding: "9px 14px", fontSize: 12, flex: 1 }}>
                      Registrar pagamento
                    </button>

                    {/* Renovar — sempre visível */}
                    <button onClick={() => confirmarRenovacao(c)} style={{ ...S.btnPri, padding: "9px 14px", fontSize: 12, flex: 1, background: `linear-gradient(135deg,${C.success},#059669)` }}>
                      Renovar
                    </button>

                    {/* Renovar em confiança — só quando expirado */}
                    {st === "expirado" && (
                      <button onClick={() => openConfianca(c)} style={{ ...S.btnSm, padding: "9px 12px", fontSize: 12, color: C.warning, borderColor: `${C.warning}50`, background: C.warningGlow }}>
                        +3 dias
                      </button>
                    )}

                    {/* Enviar cobrança — sempre visível */}
                    <button onClick={() => enviarWhatsApp(c, null, "cobranca")} style={{ ...S.btnWarn, padding: "9px 14px", fontSize: 12, flex: 1 }}>
                      Enviar cobrança
                    </button>

                    {/* Comprovante WA — ícone, só se tiver telefone e pagamento */}
                    {last && c.telefone && (
                      <button onClick={() => enviarWhatsApp(c, last, getStatusSimples(c) === "ativo" ? "renovacao" : "comprovante")} title="Enviar comprovante via WhatsApp" style={{ ...S.btnWa, padding: "8px 10px", display: "flex", alignItems: "center", justifyContent: "center" }}>
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#25d366" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
                        </svg>
                      </button>
                    )}

                    {/* Desfazer pagamento — só se tiver pagamento */}
                    {last && (
                      <button onClick={() => desfazerPagamento(c.id)} title="Desfazer último pagamento" style={{ ...S.btnSm, padding: "8px 10px", color: C.warning, borderColor: `${C.warning}40`, display: "flex", alignItems: "center", justifyContent: "center", gap: 4 }}>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={C.warning} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/>
                          <path d="M3 3v5h5"/>
                        </svg>
                      </button>
                    )}

                    {/* Editar */}
                    <button onClick={() => openForm(c)} title="Editar" style={{ ...S.btnSm, padding: "8px 10px", display: "flex", alignItems: "center", justifyContent: "center" }}>
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={C.textMuted} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
                        <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
                      </svg>
                    </button>

                    {/* Bloquear/Desbloquear */}
                    <button onClick={() => toggleAtivo(c.id, c.ativo !== false)} title={c.ativo !== false ? "Bloquear" : "Desbloquear"} style={{ ...S.btnSm, padding: "8px 10px", display: "flex", alignItems: "center", justifyContent: "center" }}>
                      {c.ativo !== false ? (
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={C.textMuted} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
                          <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
                        </svg>
                      ) : (
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={C.success} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
                          <path d="M7 11V7a5 5 0 0 1 9.9-1"/>
                        </svg>
                      )}
                    </button>

                    {/* Excluir */}
                    <button onClick={() => deleteClient(c.id)} title="Excluir" style={{ ...S.btnSm, padding: "8px 10px", display: "flex", alignItems: "center", justifyContent: "center", borderColor: `${C.danger}40` }}>
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={C.danger} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="3 6 5 6 21 6"/>
                        <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
                        <path d="M10 11v6M14 11v6"/>
                        <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>
                      </svg>
                    </button>
                  </div>

                  {/* Detalhes */}
                  {exp && (
                    <div style={{ borderTop: `1px solid ${C.border2}`, padding: "14px 16px" }}>
                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 14 }}>
                        {[
                          { label: "USUARIO",       val: c.usuario },
                          { label: "TELEFONE",      val: c.telefone ? maskTel(c.telefone) : "—" },
                          { label: "SERVIDOR",      val: c.servidorNome || "—" },
                          { label: "PLANO",         val: c.planoNome || "—" },
                          { label: "PERIODICIDADE", val: c.periodicidade === "trimestral" ? "Trimestral" : c.periodicidade === "semestral" ? "Semestral" : "Mensal" },
                          { label: "VENCIMENTO",    val: ptDate(c.vencimento) },
                          { label: "APP",           val: c.appNome || "—" },
                          { label: "SENHA",         val: null },
                        ].map(f => (
                          <div key={f.label} style={{ background: C.bgCard2, borderRadius: 8, padding: "10px 12px", border: `1px solid ${C.border2}`, gridColumn: f.label === "SENHA" ? "1 / -1" : "auto" }}>
                            <div style={{ fontSize: 10, color: C.textDim, marginBottom: 4, letterSpacing: 1 }}>{f.label}</div>
                            {f.label === "SENHA"
                              ? <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                  <span style={{ fontSize: 14, fontFamily: "monospace", color: C.white }}>{showPass[c.id] ? c.senha : "••••••••"}</span>
                                  <button onClick={() => setShowPass(p => ({ ...p, [c.id]: !p[c.id] }))} style={{ background: "none", border: "none", color: C.textMuted, cursor: "pointer", fontSize: 16 }}>{showPass[c.id] ? "hide" : "show"}</button>
                                </div>
                              : <div style={{ fontSize: 13, color: C.white }}>{f.val}</div>
                            }
                          </div>
                        ))}
                        {c.isMac && (
                          <>
                            <div style={{ background: C.bgCard2, borderRadius: 8, padding: "10px 12px", border: `1px solid ${C.border2}` }}>
                              <div style={{ fontSize: 10, color: C.textDim, marginBottom: 4, letterSpacing: 1 }}>MAC</div>
                              <div style={{ fontSize: 13, color: C.white, fontFamily: "monospace" }}>{c.mac || "—"}</div>
                            </div>
                            <div style={{ background: C.bgCard2, borderRadius: 8, padding: "10px 12px", border: `1px solid ${C.border2}` }}>
                              <div style={{ fontSize: 10, color: C.textDim, marginBottom: 4, letterSpacing: 1 }}>CODE</div>
                              <div style={{ fontSize: 13, color: C.white, fontFamily: "monospace" }}>{c.code || "—"}</div>
                            </div>
                          </>
                        )}
                        {c.obs && (
                          <div style={{ background: C.bgCard2, borderRadius: 8, padding: "10px 12px", border: `1px solid ${C.border2}`, gridColumn: "1 / -1" }}>
                            <div style={{ fontSize: 10, color: C.textDim, marginBottom: 4, letterSpacing: 1 }}>OBSERVACOES</div>
                            <div style={{ fontSize: 13, color: C.white }}>{c.obs}</div>
                          </div>
                        )}
                      </div>

                      <div style={{ fontSize: 11, fontWeight: 500, color: C.textDim, marginBottom: 10, textTransform: "uppercase", letterSpacing: 1 }}>Historico ({(c.pagamentos || []).length})</div>
                      {(c.pagamentos || []).length === 0
                        ? <div style={{ color: C.textDim, fontSize: 13 }}>Nenhum pagamento registrado</div>
                        : [...(c.pagamentos || [])].reverse().map((p, i) => (
                          <div key={i} style={{ background: C.bgCard2, borderRadius: 8, padding: "10px 12px", marginBottom: 6, border: `1px solid ${C.border2}` }}>
                            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: p.cicloInicio ? 4 : 0 }}>
                              <span style={{ fontWeight: 700, color: C.success, fontSize: 15 }}>{fmt(p.valor)}</span>
                              <span style={{ fontSize: 12, color: C.textMuted }}>{ptDate(p.data)}</span>
                            </div>
                            {p.cicloInicio && p.cicloFim && (
                              <div style={{ fontSize: 11, color: C.blueLight, marginTop: 3 }}>
                                Cobre: {ptDate(p.cicloInicio)} → {ptDate(p.cicloFim)}
                              </div>
                            )}
                            {p.obs && <div style={{ fontSize: 12, color: C.textMuted, marginTop: 3 }}>{p.obs}</div>}
                          </div>
                        ))
                      }
                    </div>
                  )}
                </div>
              );
            })}
            <div style={{ height: 20 }} />
          </div>
        )}

        {/* ══ ALERTAS ══ */}
        {view === "alertas" && (
          <div className="fin">
            <h2 style={{ fontSize: 19, fontWeight: 700, marginBottom: 20 }}>Alertas</h2>
            {[
              { title: "Vence hoje",       color: C.warning,   border: `${C.warning}40`, list: ativos.filter(c => diffDias(c.vencimento) === 0) },
              { title: "Vence amanhã",     color: C.blueLight, border: `${C.blue}50`,    list: ativos.filter(c => diffDias(c.vencimento) === 1) },
              { title: "Próximos 5 dias",  color: C.textMuted, border: C.border,         list: ativos.filter(c => { const d = diffDias(c.vencimento); return d >= 2 && d <= 5; }) },
              { title: "Expirados",        color: C.danger,    border: `${C.danger}40`,  list: ativos.filter(c => getStatusSimples(c) === "expirado") },
            ].map(group => group.list.length > 0 && (
              <div key={group.title} style={{ marginBottom: 22 }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: group.color, marginBottom: 10, textTransform: "uppercase", letterSpacing: 0.5 }}>{group.title} ({group.list.length})</div>
                {group.list.map(c => {
                  const ultimoPgto = (c.pagamentos || []).slice(-1)[0];
                  return (
                    <div key={c.id} style={{ ...S.card, borderColor: group.border, padding: "14px 16px", marginBottom: 8 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
                        <div style={{ width: 40, height: 40, borderRadius: "50%", background: `${C.blue}25`, border: `1px solid ${C.blue}40`, display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700, color: C.white, fontSize: 16, flexShrink: 0 }}>{initial(c.nome)}</div>
                        <div style={{ flex: 1 }}>
                          <div style={{ fontWeight: 500 }}>{c.nome}</div>
                          <div style={{ fontSize: 12, color: C.textMuted }}>Vence {ptDate(c.vencimento)} · {fmt(c.valor)}</div>
                          <div style={{ fontSize: 11, color: C.textDim, marginTop: 2 }}>
                            {ultimoPgto
                              ? `Último pagamento: ${ptDate(ultimoPgto.data)}`
                              : "Nenhum pagamento registrado"}
                          </div>
                        </div>
                      </div>
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                        <button onClick={() => openPay(c)} style={{ ...S.btnPri, flex: 1, padding: "9px 14px", fontSize: 12 }}>Registrar pagamento</button>
                        <button onClick={() => confirmarRenovacao(c)} style={{ ...S.btnPri, flex: 1, padding: "9px 14px", fontSize: 12, background: `linear-gradient(135deg,${C.success},#059669)` }}>Renovar</button>
                        {group.title === "Expirados" && (
                          <button onClick={() => openConfianca(c)} style={{ ...S.btnSm, padding: "9px 12px", fontSize: 12, color: C.warning, borderColor: `${C.warning}50`, background: C.warningGlow }}>+3 dias</button>
                        )}
                        <button onClick={() => enviarWhatsApp(c, null, "cobranca")} style={{ ...S.btnWarn, flex: 1, padding: "9px 14px", fontSize: 12 }}>Enviar cobrança</button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}
            {alertCount === 0 && (
              <div style={{ textAlign: "center", padding: "60px 0", color: C.textDim }}>
                <div style={{ fontSize: 48, marginBottom: 14 }}>🎉</div>
                <div style={{ fontSize: 16, fontWeight: 500 }}>Tudo em dia!</div>
              </div>
            )}
          </div>
        )}

        {/* ══ FINANCEIRO ══ */}
        {view === "financeiro" && (
          <div className="fin">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
              <h2 style={{ fontSize: 19, fontWeight: 700 }}>Financeiro</h2>
              <button onClick={() => { setDespForm({ nome: "", valor: "", tipo: "fixa", mes: mesAtual() }); setShowDespForm(true); }} style={S.btnPri}>+ Despesa</button>
            </div>

            {/* Resumo do mês */}
            <div style={{ fontSize: 11, fontWeight: 700, color: C.textDim, marginBottom: 10, textTransform: "uppercase", letterSpacing: 1.5 }}>
              Resumo — {new Date().toLocaleDateString("pt-BR", { month: "long", year: "numeric" })}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 24 }}>
              {[
                { label: "Recebido no mês", value: fmt(recebidoMes),      color: C.success,  icon: "✅" },
                { label: "Créditos",        value: fmt(creditosMes),      color: C.warning,  icon: "🖥️" },
                { label: "Despesas fixas",  value: fmt(despesasFixasMes), color: C.warning,  icon: "📋" },
                { label: "Avulsas",         value: fmt(despesasAvulsasMes), color: C.warning, icon: "📌" },
              ].map(card => (
                <div key={card.label} style={{ ...S.card, padding: "14px 16px", borderTop: `3px solid ${card.color}` }}>
                  <div style={{ fontSize: 18, marginBottom: 8 }}>{card.icon}</div>
                  <div style={{ fontSize: 18, fontWeight: 900, color: card.color }}>{card.value}</div>
                  <div style={{ fontSize: 11, color: C.textDim, marginTop: 3 }}>{card.label}</div>
                </div>
              ))}
            </div>

            {/* Saldo destaque */}
            <div style={{ ...S.card, padding: "18px", marginBottom: 24, borderColor: saldoMes >= 0 ? `${C.success}60` : `${C.danger}60`, background: saldoMes >= 0 ? `${C.success}10` : `${C.danger}10`, textAlign: "center" }}>
              <div style={{ fontSize: 13, color: C.textMuted, marginBottom: 6 }}>Saldo do mês</div>
              <div style={{ fontSize: 32, fontWeight: 900, color: saldoMes >= 0 ? C.success : C.danger }}>{fmt(saldoMes)}</div>
              <div style={{ fontSize: 11, color: C.textDim, marginTop: 4 }}>Recebido ({fmt(recebidoMes)}) − Despesas ({fmt(totalDespesas)})</div>
            </div>

            {/* Créditos do mês */}
            <div style={{ fontSize: 11, fontWeight: 700, color: C.textDim, marginBottom: 10, marginTop: 16, textTransform: "uppercase", letterSpacing: 1.5 }}>Créditos registrados — {new Date().toLocaleDateString("pt-BR", { month: "long" })}</div>
            {despesas.filter(d => d.tipo === "credito" && d.mes === mes).length === 0
              ? <div style={{ color: C.textDim, fontSize: 13, marginBottom: 16 }}>Nenhum crédito registrado este mês</div>
              : despesas.filter(d => d.tipo === "credito" && d.mes === mes).map(d => (
                <div key={d.id} style={{ ...S.card, padding: "12px 16px", marginBottom: 8, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <div>
                    <div style={{ fontWeight: 500, fontSize: 14 }}>{d.nome}</div>
                    {d.obs && <div style={{ fontSize: 12, color: C.textMuted }}>{d.obs}</div>}
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <span style={{ fontWeight: 700, color: C.warning }}>{fmt(d.valor)}</span>
                    <button onClick={() => deleteDespesa(d.id)} style={{ ...S.btnSm, padding: "5px 8px", borderColor: `${C.danger}40` }}>
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke={C.danger} strokeWidth="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
                    </button>
                  </div>
                </div>
              ))
            }
            {despesas.filter(d => d.tipo === "fixa").length === 0
              ? <div style={{ color: C.textDim, fontSize: 13, marginBottom: 16 }}>Nenhuma despesa fixa cadastrada</div>
              : despesas.filter(d => d.tipo === "fixa").map(d => (
                <div key={d.id} style={{ ...S.card, padding: "12px 16px", marginBottom: 8, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <div>
                    <div style={{ fontWeight: 500, fontSize: 14 }}>{d.nome}</div>
                    <div style={{ fontSize: 12, color: C.textMuted }}>Mensal</div>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <span style={{ fontWeight: 700, color: C.warning }}>{fmt(d.valor)}</span>
                    <button onClick={() => deleteDespesa(d.id)} style={{ ...S.btnSm, padding: "5px 8px", borderColor: `${C.danger}40` }}>
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke={C.danger} strokeWidth="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
                    </button>
                  </div>
                </div>
              ))
            }

            {/* Despesas avulsas do mês */}
            <div style={{ fontSize: 11, fontWeight: 700, color: C.textDim, marginBottom: 10, marginTop: 16, textTransform: "uppercase", letterSpacing: 1.5 }}>Despesas avulsas — {new Date().toLocaleDateString("pt-BR", { month: "long" })}</div>
            {despesas.filter(d => d.tipo === "avulsa" && d.mes === mes).length === 0
              ? <div style={{ color: C.textDim, fontSize: 13 }}>Nenhuma despesa avulsa este mês</div>
              : despesas.filter(d => d.tipo === "avulsa" && d.mes === mes).map(d => (
                <div key={d.id} style={{ ...S.card, padding: "12px 16px", marginBottom: 8, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <div>
                    <div style={{ fontWeight: 500, fontSize: 14 }}>{d.nome}</div>
                    {d.obs && <div style={{ fontSize: 12, color: C.textMuted }}>{d.obs}</div>}
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <span style={{ fontWeight: 700, color: C.warning }}>{fmt(d.valor)}</span>
                    <button onClick={() => deleteDespesa(d.id)} style={{ ...S.btnSm, padding: "5px 8px", borderColor: `${C.danger}40` }}>
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke={C.danger} strokeWidth="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
                    </button>
                  </div>
                </div>
              ))
            }
          </div>
        )}

        {view === "financeiro" && (
          <div style={{ ...S.card, padding: 16, marginTop: 20, borderColor: `${C.danger}40` }}>
            <div style={{ fontWeight: 700, marginBottom: 6 }}>Limpar movimentação</div>
            <div style={{ fontSize: 12, color: C.textMuted, marginBottom: 12 }}>Apaga todos os pagamentos e despesas. Mantém clientes e servidores.</div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button onClick={baixarBackupMovimentacao} style={S.btnSec}>Baixar backup (planilha)</button>
              <button onClick={limparMovimentacao} style={{ ...S.btnSec, color: C.danger, borderColor: `${C.danger}60` }}>Apagar movimentação</button>
            </div>
          </div>
        )}

        {/* ══ SERVIDORES ══ */}
        {view === "servidores" && (
          <div className="fin">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
              <h2 style={{ fontSize: 19, fontWeight: 700 }}>Servidores</h2>
              <button onClick={() => openServForm()} style={S.btnPri}>+ Novo servidor</button>
            </div>

            {servidores.length === 0 && <div style={{ color: C.textDim, padding: "30px 0", textAlign: "center" }}>Nenhum servidor cadastrado</div>}

            {servidores.map(s => (
              <div key={s.id} style={{ ...S.card, padding: "16px", marginBottom: 10 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 12 }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 16 }}>{s.nome}</div>
                    <div style={{ fontSize: 12, color: C.textMuted, marginTop: 2 }}>Custo de compra: <span style={{ color: C.warning }}>{fmt(s.creditoValor)}</span></div>
                  </div>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button onClick={() => openServForm(s)} style={{ ...S.btnSm, padding: "6px 10px" }}>✏</button>
                    <button onClick={() => deleteServ(s.id)} style={{ ...S.btnSm, padding: "6px 10px" }}>🗑</button>
                  </div>
                </div>
                {(s.planos || []).length > 0 && (
                  <div>
                    <div style={{ fontSize: 11, color: C.textDim, marginBottom: 8, textTransform: "uppercase", letterSpacing: 1 }}>Planos</div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                      {s.planos.map(p => (
                        <div key={p.id} style={{ background: C.bgCard2, border: `1px solid ${C.border2}`, borderRadius: 8, padding: "6px 12px", fontSize: 12 }}>
                          <span style={{ color: C.white }}>{p.nome}</span>
                          <span style={{ color: C.success, marginLeft: 8, fontWeight: 700 }}>{fmt(p.valor)}</span>
                          <span style={{ color: C.textMuted, marginLeft: 6, fontSize: 10, background: C.bgCard, padding: "1px 6px", borderRadius: 8 }}>
                            {p.periodicidade === "trimestral" ? "Trim." : p.periodicidade === "semestral" ? "Sem." : "Mens."}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </main>

      {/* ══ BOTTOM NAV — só mobile ══ */}
      {isMobile && (
        <nav style={{
          position: "fixed", bottom: 0, left: 0, right: 0, zIndex: 100,
          background: C.navBg, borderTop: `1px solid ${C.border}`,
          display: "flex", justifyContent: "space-around", alignItems: "center", height: 62, padding: "0 4px",
          boxShadow: `0 -1px 20px ${C.blueGlow2}`
        }}>
          {navItems.map(t => (
            <button key={t.key} onClick={() => setView(t.key)} style={{
              flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
              gap: 2, background: "none", border: "none", cursor: "pointer", padding: "6px 4px", borderRadius: 10,
              color: view === t.key ? C.blueBright : "rgba(255,255,255,0.35)", fontFamily: "'Roboto',sans-serif", transition: "all .15s"
            }}>
              <span style={{ fontSize: 22 }}>{t.icon}</span>
              <span style={{ fontSize: 10, fontWeight: view === t.key ? 700 : 400 }}>{t.label}</span>
              {view === t.key && <div style={{ width: 20, height: 2, background: C.blueBright, borderRadius: 1, boxShadow: `0 0 6px ${C.blueBright}` }} />}
            </button>
          ))}
        </nav>
      )}

      {/* ══ FAB ══ */}
      {view === "clientes" && (
        <button onClick={() => openForm()} style={{
          position: "fixed", bottom: isMobile ? 74 : 24, right: 18, zIndex: 99,
          width: 54, height: 54, borderRadius: "50%", border: "none", cursor: "pointer",
          background: `linear-gradient(135deg, ${C.blueBright}, ${C.blueDark})`,
          color: "#fff", fontSize: 28, boxShadow: `0 4px 20px ${C.blueGlow}`,
          display: "flex", alignItems: "center", justifyContent: "center"
        }}>+</button>
      )}

      {/* ══ MODAL CLIENTE ══ */}
      {showForm && (
        <BottomSheet onClose={() => setShowForm(false)}>
          <h3 style={{ fontSize: 17, fontWeight: 700, marginBottom: 18 }}>{editingClient ? "Editar cliente" : "Novo cliente"}</h3>

          {[
            { label: "Nome *", key: "nome", placeholder: "Ex: Joao Silva" },
            { label: "Usuario *", key: "usuario", placeholder: "Ex: joaosilva" },
            { label: "Senha *", key: "senha", placeholder: "Senha do cliente" },
          ].map(f => (
            <div key={f.key} style={{ marginBottom: 12 }}>
              <Label>{f.label}</Label>
              <input value={form[f.key]} onChange={e => setForm(p => ({ ...p, [f.key]: e.target.value }))} placeholder={f.placeholder} style={S.input} />
            </div>
          ))}

          {/* Servidor */}
          <div style={{ marginBottom: 12 }}>
            <Label>Servidor</Label>
            <select value={form.servidorId} onChange={e => handleServChange(e.target.value)} style={{ ...S.input, cursor: "pointer" }}>
              <option value="">-- Selecione --</option>
              {servidores.map(s => <option key={s.id} value={s.id}>{s.nome}</option>)}
            </select>
          </div>

          {/* Plano */}
          {form.servidorId && (
            <div style={{ marginBottom: 12 }}>
              <Label>Plano</Label>
              <select value={form.planoId} onChange={e => handlePlanoChange(e.target.value)} style={{ ...S.input, cursor: "pointer" }}>
                <option value="">-- Selecione --</option>
                {(servidores.find(s => s.id === form.servidorId)?.planos || []).map(p => (
                  <option key={p.id} value={p.id}>
                    {p.nome} — {fmt(p.valor)} ({p.periodicidade === "trimestral" ? "Trimestral" : p.periodicidade === "semestral" ? "Semestral" : "Mensal"})
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Periodicidade (readonly, vem do plano) */}
          {form.planoId && (
            <div style={{ marginBottom: 12, background: C.bgCard2, borderRadius: 8, padding: "10px 14px", border: `1px solid ${C.border2}`, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontSize: 12, color: C.textMuted, textTransform: "uppercase", letterSpacing: 1 }}>Periodicidade</span>
              <span style={{ fontSize: 13, color: C.blueLight, fontWeight: 600 }}>
                {form.periodicidade === "trimestral" ? "Trimestral (+90 dias)" : form.periodicidade === "semestral" ? "Semestral (+180 dias)" : "Mensal (+30 dias)"}
              </span>
            </div>
          )}

          {/* Valor */}
          <div style={{ marginBottom: 12 }}>
            <Label>Valor mensal *</Label>
            <input inputMode="numeric" value={form.valor}
              onChange={e => setForm(p => ({ ...p, valor: maskValor(e.target.value) }))}
              placeholder="R$ 0,00" style={S.input} />
          </div>

          {/* Telefone */}
          <div style={{ marginBottom: 12 }}>
            <Label>Telefone / WhatsApp</Label>
            <input inputMode="numeric" value={form.telefone}
              onChange={e => setForm(p => ({ ...p, telefone: maskTel(e.target.value) }))}
              placeholder="(87) 99999-9999" style={S.input} />
          </div>

          {/* Vencimento */}
          <div style={{ marginBottom: 12 }}>
            <Label>Data de vencimento *</Label>
            <input type="date" value={form.vencimento}
              onChange={e => setForm(p => ({ ...p, vencimento: e.target.value }))}
              style={S.input} />
          </div>

          {/* App */}
          <div style={{ marginBottom: 12 }}>
            <Label>App que usara</Label>
            <input value={form.appNome} onChange={e => setForm(p => ({ ...p, appNome: e.target.value }))} placeholder="Ex: IPTV Smarters" style={S.input} />
          </div>

          {/* MAC checkbox */}
          <div style={{ marginBottom: 12, display: "flex", alignItems: "center", gap: 10 }}>
            <input type="checkbox" id="isMac" checked={form.isMac} onChange={e => setForm(p => ({ ...p, isMac: e.target.checked, mac: "", code: "" }))}
              style={{ width: 18, height: 18, accentColor: C.blue, cursor: "pointer" }} />
            <label htmlFor="isMac" style={{ fontSize: 14, color: C.textLight, cursor: "pointer", fontWeight: 500 }}>App via MAC</label>
          </div>

          {form.isMac && (
            <>
              <div style={{ marginBottom: 12 }}>
                <Label>MAC</Label>
                <input inputMode="numeric" value={form.mac}
                  onChange={e => setForm(p => ({ ...p, mac: maskMac(e.target.value) }))}
                  placeholder="00:00:00:00:00:00" style={{ ...S.input, fontFamily: "monospace" }} />
              </div>
              <div style={{ marginBottom: 12 }}>
                <Label>Code</Label>
                <input value={form.code} onChange={e => setForm(p => ({ ...p, code: e.target.value.replace(/\D/g, "") }))}
                  placeholder="Codigo de ativacao" style={{ ...S.input, fontFamily: "monospace" }} />
              </div>
            </>
          )}

          {/* Observações */}
          <div style={{ marginBottom: 12 }}>
            <Label>Observacoes</Label>
            <textarea value={form.obs} onChange={e => setForm(p => ({ ...p, obs: e.target.value }))}
              placeholder="Alguma observacao sobre o cliente..."
              rows={3} style={{ ...S.input, resize: "vertical", lineHeight: 1.5 }} />
          </div>

          <div style={{ display: "flex", gap: 10, marginTop: 18 }}>
            <button onClick={() => setShowForm(false)} style={{ ...S.btnSec, flex: 1 }}>Cancelar</button>
            <button onClick={saveForm} disabled={saving} style={{ ...S.btnPri, flex: 1 }}>{saving ? "Salvando..." : "Salvar"}</button>
          </div>
        </BottomSheet>
      )}

      {/* ══ MODAL SERVIDOR ══ */}
      {showServForm && (
        <BottomSheet onClose={() => setShowServForm(false)}>
          <h3 style={{ fontSize: 17, fontWeight: 700, marginBottom: 18 }}>{editingServ ? "Editar servidor" : "Novo servidor"}</h3>

          <div style={{ marginBottom: 12 }}>
            <Label>Nome do servidor *</Label>
            <input value={servForm.nome} onChange={e => setServForm(f => ({ ...f, nome: e.target.value }))} placeholder="Ex: NetMax" style={S.input} />
          </div>

          <div style={{ marginBottom: 18 }}>
            <Label>Custo de compra (seu custo)</Label>
            <input inputMode="numeric" value={servForm.creditoValor}
              onChange={e => setServForm(f => ({ ...f, creditoValor: maskValor(e.target.value) }))}
              placeholder="R$ 0,00" style={S.input} />
          </div>

          {/* Planos */}
          <div style={{ marginBottom: 12 }}>
            <Label>Planos</Label>
            {servForm.planos.map(p => (
              <div key={p.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", background: C.bgCard2, borderRadius: 8, padding: "10px 12px", marginBottom: 6, border: `1px solid ${C.border2}` }}>
                <div>
                  <span style={{ fontSize: 14, color: C.white }}>{p.nome}</span>
                  <span style={{ color: C.success, marginLeft: 8, fontWeight: 700 }}>{fmt(p.valor)}</span>
                  <span style={{ color: C.textMuted, marginLeft: 8, fontSize: 12, background: C.bgCard, padding: "2px 8px", borderRadius: 10, border: `1px solid ${C.border2}` }}>
                    {p.periodicidade === "trimestral" ? "Trimestral" : p.periodicidade === "semestral" ? "Semestral" : "Mensal"}
                  </span>
                </div>
                <button onClick={() => removePlano(p.id)} style={{ background: "none", border: "none", color: C.danger, cursor: "pointer", fontSize: 18, flexShrink: 0 }}>×</button>
              </div>
            ))}

            {/* Adicionar novo plano */}
            <div style={{ background: C.bgCard2, borderRadius: 10, padding: "12px", marginTop: 10, border: `1px solid ${C.border}` }}>
              <div style={{ fontSize: 11, color: C.textMuted, marginBottom: 10, textTransform: "uppercase", letterSpacing: 1 }}>Novo plano</div>
              <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
                <input value={newPlano.nome} onChange={e => setNewPlano(p => ({ ...p, nome: e.target.value }))} placeholder="Nome do plano" style={{ ...S.input, flex: 2 }} />
                <input inputMode="numeric" value={newPlano.valor}
                  onChange={e => setNewPlano(p => ({ ...p, valor: maskValor(e.target.value) }))}
                  placeholder="R$ 0,00" style={{ ...S.input, flex: 1 }} />
              </div>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <select value={newPlano.periodicidade} onChange={e => setNewPlano(p => ({ ...p, periodicidade: e.target.value }))}
                  style={{ ...S.input, flex: 1, cursor: "pointer" }}>
                  <option value="mensal">Mensal</option>
                  <option value="trimestral">Trimestral</option>
                  <option value="semestral">Semestral</option>
                </select>
                <button onClick={addPlano} style={{ ...S.btnPri, padding: "12px 20px", fontSize: 14, flexShrink: 0 }}>+ Adicionar</button>
              </div>
            </div>
          </div>

          <div style={{ display: "flex", gap: 10, marginTop: 18 }}>
            <button onClick={() => setShowServForm(false)} style={{ ...S.btnSec, flex: 1 }}>Cancelar</button>
            <button onClick={saveServForm} disabled={saving} style={{ ...S.btnPri, flex: 1 }}>{saving ? "Salvando..." : "Salvar"}</button>
          </div>
        </BottomSheet>
      )}

      {/* ══ MODAL PAGAMENTO ══ */}
      {payModal && (
        <BottomSheet onClose={() => setPayModal(null)}>
          <h3 style={{ fontSize: 17, fontWeight: 700, marginBottom: 4 }}>Registrar pagamento</h3>
          <div style={{ fontSize: 13, color: C.textMuted, marginBottom: 18 }}>{payModal.nome}</div>

          <div style={{ marginBottom: 12 }}>
            <Label>Valor recebido *</Label>
            <input inputMode="numeric" value={payForm.valor}
              onChange={e => setPayForm(p => ({ ...p, valor: maskValor(e.target.value) }))}
              placeholder="R$ 0,00" style={S.input} />
          </div>
          <div style={{ marginBottom: 12 }}>
            <Label>Data do pagamento *</Label>
            <input type="date" value={payForm.data} onChange={e => setPayForm(p => ({ ...p, data: e.target.value }))} style={S.input} />
          </div>
          <div style={{ marginBottom: 16 }}>
            <Label>Observação (opcional)</Label>
            <input value={payForm.obs} onChange={e => setPayForm(p => ({ ...p, obs: e.target.value }))} placeholder="Ex: Pix, boleto..." style={S.input} />
          </div>

          {/* Checkbox renovar */}
          <div onClick={() => {
            const c = clients.find(x => x.id === payModal.id);
            const dias = perioDias(c?.periodicidade || "mensal");
            const diff = diffDias(c?.vencimento);
            const novoVenc = diff <= 0 ? addDias(payForm.data, dias) : addDias(c?.vencimento, dias);
            setPayForm(p => ({ ...p, renovar: !p.renovar, novoVenc: !p.renovar ? novoVenc : "" }));
          }}
            style={{ display: "flex", alignItems: "center", gap: 12, background: payForm.renovar ? `${C.success}18` : C.bgCard2, border: `1px solid ${payForm.renovar ? C.success + "60" : C.border}`, borderRadius: 10, padding: "12px 14px", marginBottom: payForm.renovar ? 12 : 20, cursor: "pointer", transition: "all .2s" }}>
            <div style={{ width: 22, height: 22, borderRadius: 6, border: `2px solid ${payForm.renovar ? C.success : C.border}`, background: payForm.renovar ? C.success : "transparent", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, transition: "all .2s" }}>
              {payForm.renovar && <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>}
            </div>
            <div>
              <div style={{ fontSize: 14, fontWeight: 600, color: payForm.renovar ? C.success : C.textLight }}>Renovar acesso</div>
              <div style={{ fontSize: 11, color: C.textMuted, marginTop: 2 }}>
                {payForm.renovar ? "Novo vencimento calculado abaixo" : "Marque para renovar junto com o pagamento"}
              </div>
            </div>
          </div>

          {/* Campo de data do novo vencimento — aparece quando renovar está marcado */}
          {payForm.renovar && (
            <div style={{ marginBottom: 20 }}>
              <Label>Novo vencimento</Label>
              <input type="date" value={payForm.novoVenc || ""}
                onChange={e => setPayForm(p => ({ ...p, novoVenc: e.target.value }))}
                style={S.input} />
              <div style={{ fontSize: 11, color: C.textDim, marginTop: 6 }}>
                Calculado automaticamente. Altere se necessário.
              </div>
            </div>
          )}

          <div style={{ display: "flex", gap: 10 }}>
            <button onClick={() => setPayModal(null)} style={{ ...S.btnSec, flex: 1 }}>Cancelar</button>
            <button onClick={registrarPagamento} disabled={saving} style={{ background: `linear-gradient(135deg,${C.success},#059669)`, color: "#fff", border: "none", borderRadius: 8, padding: 14, flex: 1, fontSize: 14, fontWeight: 700, cursor: "pointer", fontFamily: "'Roboto',sans-serif" }}>
              {saving ? "Salvando..." : "Confirmar"}
            </button>
          </div>
        </BottomSheet>
      )}

      {/* ══ MODAL POS-PAGAMENTO ══ */}
      {lastPay && (
        <BottomSheet onClose={() => setLastPay(null)}>
          <div style={{ textAlign: "center", paddingTop: 8 }}>
            <div style={{ fontSize: 52, marginBottom: 14 }}>✅</div>
            <h3 style={{ fontSize: 18, fontWeight: 700, marginBottom: 6 }}>Pagamento registrado!</h3>
            <div style={{ fontSize: 13, color: C.textMuted, marginBottom: 8 }}>{lastPay.client.nome}</div>
            <div style={{ fontSize: 30, fontWeight: 900, color: C.success, marginBottom: 12 }}>{fmt(lastPay.pagamento.valor)}</div>
            {lastPay.renovado
              ? <div style={{ fontSize: 13, color: C.success, background: `${C.success}15`, borderRadius: 8, padding: "8px 14px", marginBottom: 20 }}>
                  Renovação aplicada · Próx. vencimento: {ptDate(lastPay.client.vencimento)}
                </div>
              : <div style={{ fontSize: 13, color: C.warning, background: `${C.warning}15`, borderRadius: 8, padding: "8px 14px", marginBottom: 20 }}>
                  Pagamento registrado. Renovação será aplicada no vencimento ({ptDate(lastPay.client.vencimento)}).
                </div>
            }
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {lastPay.client.telefone && (
                <button onClick={() => { enviarWhatsApp(lastPay.client, lastPay.pagamento, lastPay.renovado ? "renovacao" : "comprovante"); setLastPay(null); }}
                  style={{ ...S.btnPri, width: "100%", padding: 14, background: "linear-gradient(135deg,#128c3e,#075e29)" }}>
                  {lastPay.renovado ? "Enviar confirmação de renovação" : "Enviar confirmação de pagamento"}
                </button>
              )}
              <button onClick={() => setLastPay(null)} style={{ ...S.btnSec, width: "100%", padding: 14 }}>Fechar</button>
            </div>
          </div>
        </BottomSheet>
      )}
      {/* ══ MODAL DESPESA ══ */}
      {showDespForm && (
        <BottomSheet onClose={() => setShowDespForm(false)}>
          <h3 style={{ fontSize: 17, fontWeight: 700, marginBottom: 20 }}>Nova despesa</h3>

          <div style={{ marginBottom: 12 }}>
            <Label>Nome *</Label>
            <input value={despForm.nome} onChange={e => setDespForm(p => ({ ...p, nome: e.target.value }))} placeholder="Ex: Assinatura app gestão" style={S.input} />
          </div>

          <div style={{ marginBottom: 12 }}>
            <Label>Valor *</Label>
            <input inputMode="numeric" value={despForm.valor}
              onChange={e => setDespForm(p => ({ ...p, valor: maskValor(e.target.value) }))}
              placeholder="R$ 0,00" style={S.input} />
          </div>

          <div style={{ marginBottom: 12 }}>
            <Label>Tipo</Label>
            <div style={{ display: "flex", gap: 8 }}>
              {[{ key: "fixa", label: "Fixa (todo mês)" }, { key: "avulsa", label: "Avulsa (mês específico)" }].map(t => (
                <button key={t.key} onClick={() => setDespForm(p => ({ ...p, tipo: t.key }))}
                  style={{ flex: 1, padding: "10px", borderRadius: 8, border: `1px solid ${despForm.tipo === t.key ? C.blue : C.border}`, background: despForm.tipo === t.key ? `${C.blue}25` : C.bgCard2, color: despForm.tipo === t.key ? C.blueLight : C.textMuted, fontSize: 13, cursor: "pointer", fontFamily: "'Roboto',sans-serif" }}>
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          {despForm.tipo === "avulsa" && (
            <div style={{ marginBottom: 12 }}>
              <Label>Mês de referência</Label>
              <input type="month" value={despForm.mes}
                onChange={e => setDespForm(p => ({ ...p, mes: e.target.value }))}
                style={S.input} />
            </div>
          )}

          <div style={{ marginBottom: 12 }}>
            <Label>Observação (opcional)</Label>
            <input value={despForm.obs || ""} onChange={e => setDespForm(p => ({ ...p, obs: e.target.value }))} placeholder="Ex: App cliente João" style={S.input} />
          </div>

          <div style={{ display: "flex", gap: 10, marginTop: 20 }}>
            <button onClick={() => setShowDespForm(false)} style={{ ...S.btnSec, flex: 1 }}>Cancelar</button>
            <button onClick={saveDespesa} disabled={saving} style={{ ...S.btnPri, flex: 1 }}>{saving ? "Salvando..." : "Salvar"}</button>
          </div>
        </BottomSheet>
      )}
      {renovModal && (
        <div style={S.overlay}>
          <div style={{
            ...S.card, width: "100%", maxWidth: 560, borderRadius: "20px 20px 0 0",
            padding: "8px 0 0", maxHeight: "93vh", overflowY: "auto",
            animation: "slideUp 0.25s ease"
          }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "8px 16px 12px" }}>
              <div style={{ width: 40, height: 4, background: C.border, borderRadius: 2 }} />
              <button onClick={() => setRenovModal(null)} style={{ background: C.bgCard2, border: `1px solid ${C.border}`, borderRadius: "50%", width: 30, height: 30, color: C.textMuted, cursor: "pointer", fontSize: 18, display: "flex", alignItems: "center", justifyContent: "center" }}>×</button>
            </div>
            <div style={{ padding: "0 20px 36px" }}>
              <h3 style={{ fontSize: 17, fontWeight: 700, marginBottom: 4 }}>Renovar acesso</h3>
              <div style={{ fontSize: 13, color: C.textMuted, marginBottom: 20 }}>{renovModal.client.nome}</div>

              <div style={{ background: C.bgCard2, borderRadius: 10, padding: "12px 14px", marginBottom: 18, border: `1px solid ${C.border2}` }}>
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
                  <span style={{ fontSize: 12, color: C.textMuted }}>Vencimento atual</span>
                  <span style={{ fontSize: 13, color: C.white, fontWeight: 500 }}>{ptDate(renovModal.client.vencimento)}</span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span style={{ fontSize: 12, color: C.textMuted }}>Periodicidade</span>
                  <span style={{ fontSize: 13, color: C.blueLight, fontWeight: 500 }}>
                    {renovModal.client.periodicidade === "trimestral" ? "Trimestral" : renovModal.client.periodicidade === "semestral" ? "Semestral" : "Mensal"}
                  </span>
                </div>
              </div>

              <div style={{ marginBottom: 20 }}>
                <Label>Novo vencimento</Label>
                <input type="date" value={renovModal.novoVenc}
                  onChange={e => setRenovModal(r => ({ ...r, novoVenc: e.target.value }))}
                  style={S.input} />
                <div style={{ fontSize: 11, color: C.textMuted, marginTop: 6 }}>
                  Calculado automaticamente. Altere se necessário.
                </div>
              </div>

              <div style={{ display: "flex", gap: 10 }}>
                <button onClick={() => setRenovModal(null)} style={{ ...S.btnSec, flex: 1 }}>Cancelar</button>
                <button onClick={executarRenovacao} disabled={saving} style={{ ...S.btnPri, flex: 1, background: `linear-gradient(135deg,${C.success},#059669)`, padding: 14, fontSize: 14, fontWeight: 700 }}>
                  {saving ? "Salvando..." : "✓ Confirmar renovação"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ══ MODAL PÓS-RENOVAÇÃO ══ */}
      {renovacaoOk && (
        <div style={S.overlay}>
          <div style={{
            ...S.card, width: "100%", maxWidth: 560, borderRadius: "20px 20px 0 0",
            padding: "28px 20px 36px", animation: "slideUp 0.25s ease", textAlign: "center"
          }}>
            <div style={{ fontSize: 48, marginBottom: 14 }}>🔄</div>
            <h3 style={{ fontSize: 18, fontWeight: 700, marginBottom: 6 }}>Acesso renovado!</h3>
            <div style={{ fontSize: 13, color: C.textMuted, marginBottom: 6 }}>{renovacaoOk.nome}</div>
            <div style={{ fontSize: 14, color: C.success, marginBottom: 24 }}>
              Próx. vencimento: {ptDate(renovacaoOk.vencimento)}
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {renovacaoOk.telefone && (
                <button onClick={() => { enviarWhatsApp(renovacaoOk, null, "renovacao_simples"); setRenovacaoOk(null); }}
                  style={{ ...S.btnPri, width: "100%", padding: 14, background: "linear-gradient(135deg,#128c3e,#075e29)" }}>
                  Enviar confirmação via WhatsApp
                </button>
              )}
              <button onClick={() => setRenovacaoOk(null)} style={{ ...S.btnSec, width: "100%", padding: 14 }}>Fechar</button>
            </div>
          </div>
        </div>
      )}

      {/* ══ MODAL RENOVAR EM CONFIANÇA ══ */}
      {confiancaModal && (
        <div style={S.overlay}>
          <div style={{
            ...S.card, width: "100%", maxWidth: 560, borderRadius: "20px 20px 0 0",
            padding: "8px 0 0", animation: "slideUp 0.25s ease"
          }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "8px 16px 12px" }}>
              <div style={{ width: 40, height: 4, background: C.border, borderRadius: 2 }} />
              <button onClick={() => setConfiancaModal(null)} style={{ background: C.bgCard2, border: `1px solid ${C.border}`, borderRadius: "50%", width: 30, height: 30, color: C.textMuted, cursor: "pointer", fontSize: 18, display: "flex", alignItems: "center", justifyContent: "center" }}>×</button>
            </div>
            <div style={{ padding: "0 20px 36px" }}>
              <h3 style={{ fontSize: 17, fontWeight: 700, marginBottom: 4 }}>Renovar em confiança</h3>
              <div style={{ fontSize: 13, color: C.textMuted, marginBottom: 20 }}>{confiancaModal.client.nome}</div>

              <div style={{ background: C.warningGlow, border: `1px solid ${C.warning}40`, borderRadius: 10, padding: "12px 14px", marginBottom: 18 }}>
                <div style={{ fontSize: 12, color: C.warning, fontWeight: 600, marginBottom: 4 }}>⚠ Liberação temporária</div>
                <div style={{ fontSize: 12, color: C.textMuted }}>+3 dias sem registro de crédito. Solicite o pagamento em seguida.</div>
              </div>

              <div style={{ marginBottom: 20 }}>
                <Label>Nova data de vencimento</Label>
                <input type="date" value={confiancaModal.novoVenc}
                  onChange={e => setConfiancaModal(r => ({ ...r, novoVenc: e.target.value }))}
                  style={S.input} />
                <div style={{ fontSize: 11, color: C.textDim, marginTop: 6 }}>
                  Calculado: hoje + 3 dias. Altere se necessário.
                </div>
              </div>

              <div style={{ display: "flex", gap: 10 }}>
                <button onClick={() => setConfiancaModal(null)} style={{ ...S.btnSec, flex: 1 }}>Cancelar</button>
                <button onClick={executarConfianca} disabled={saving}
                  style={{ flex: 1, background: `linear-gradient(135deg,${C.warning},#cc7a00)`, color: "#fff", border: "none", borderRadius: 10, padding: 14, fontSize: 14, fontWeight: 700, cursor: "pointer", fontFamily: "'Roboto',sans-serif" }}>
                  {saving ? "Salvando..." : "Confirmar +3 dias"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
