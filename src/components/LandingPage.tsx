import { useState } from 'react';
import {
  ArrowRight,
  Check,
  Download,
  Globe,
  Image as ImageIcon,
  Link2,
  Paintbrush,
  Palette,
  ShieldCheck,
  Type,
} from 'lucide-react';
import { BrandLogo } from './BrandLogo';

interface LandingPageProps {
  onOpenWorkspace: () => void;
  onOpenAuth?: () => void;
  isAuthenticated?: boolean;
}

type MockupTool = 'texto' | 'imagem' | 'cor';

const HEADLINE_SAMPLES = [
  'Oferta validada pronta para escalar hoje.',
  'Página clonada com novo link de checkout.',
  'Sua estrutura de conversão no seu domínio.',
];

const BUTTON_STYLES = [
  { bg: 'bg-[#0A0A0A] text-white border-[#0A0A0A]', label: 'Preto sólido' },
  { bg: 'bg-[#262626] text-white border-[#262626]', label: 'Grafite' },
  { bg: 'bg-white text-[#0A0A0A] border-[#0A0A0A]', label: 'Contorno' },
];

export function LandingPage({ onOpenWorkspace, onOpenAuth, isAuthenticated }: LandingPageProps) {
  const [activeTool, setActiveTool] = useState<MockupTool>('texto');
  const [headlineIndex, setHeadlineIndex] = useState(0);
  const [showImageSlot, setShowImageSlot] = useState(false);
  const [buttonStyleIndex, setButtonStyleIndex] = useState(0);

  const handleToolClick = (tool: MockupTool) => {
    setActiveTool(tool);
    if (tool === 'texto') {
      setHeadlineIndex((prev) => (prev + 1) % HEADLINE_SAMPLES.length);
    } else if (tool === 'imagem') {
      setShowImageSlot((prev) => !prev);
    } else {
      setButtonStyleIndex((prev) => (prev + 1) % BUTTON_STYLES.length);
    }
  };

  return (
    <div className="min-h-screen bg-white text-[#0A0A0A] flex flex-col">
      {/* Header fixo minimalista */}
      <header className="sticky top-0 z-30 bg-white/90 backdrop-blur-md border-b border-[#E5E5E5]">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            className="focus-visible:outline-offset-4"
            aria-label="ClonerX início"
          >
            <BrandLogo />
          </button>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#525252]">
            <a
              href="#recursos"
              className="hover:text-[#0A0A0A] transition-colors whitespace-nowrap shrink-0"
            >
              Recursos
            </a>
            <a
              href="#fluxo"
              className="hover:text-[#0A0A0A] transition-colors whitespace-nowrap shrink-0"
            >
              Como funciona
            </a>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            {!isAuthenticated && onOpenAuth && (
              <button
                type="button"
                onClick={onOpenAuth}
                className="px-3 py-2 text-sm font-medium text-[#525252] hover:text-[#0A0A0A] transition-colors whitespace-nowrap shrink-0"
              >
                Entrar
              </button>
            )}
            <button
              type="button"
              onClick={onOpenWorkspace}
              className="px-4 py-2 text-sm font-semibold bg-[#0A0A0A] text-white rounded-lg hover:bg-[#171717] transition-colors whitespace-nowrap shrink-0"
            >
              Abrir workspace
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* Hero Section (2 colunas) */}
        <section className="relative bg-hairline-grid border-b border-[#E5E5E5]">
          <div className="max-w-6xl mx-auto px-6 py-16 md:py-24">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-14 items-center">
              {/* Esquerda */}
              <div className="lg:col-span-6 space-y-6">
                <p className="text-xs font-semibold tracking-[0.14em] uppercase text-[#525252]">
                  ClonerX
                </p>

                <h1 className="font-display font-extrabold text-[clamp(2.4rem,4.5vw,3.75rem)] leading-[1.06] tracking-[-0.035em] text-[#0A0A0A]">
                  Sua próxima página pronta.{' '}
                  <span className="text-[#525252]">Do clone ao checkout.</span>
                </h1>

                <p className="text-base md:text-lg text-[#525252] leading-relaxed max-w-lg">
                  Capture páginas de vendas, edite a estrutura visualmente e troque links de
                  checkout em segundos.
                </p>

                <div className="pt-2 flex flex-wrap items-center gap-4">
                  <button
                    type="button"
                    onClick={onOpenWorkspace}
                    className="inline-flex items-center gap-2.5 px-6 py-3.5 text-sm font-semibold bg-[#0A0A0A] text-white rounded-lg hover:bg-[#171717] transition-all duration-150 whitespace-nowrap shrink-0"
                  >
                    Abrir workspace
                    <ArrowRight className="w-4 h-4" strokeWidth={2} />
                  </button>
                </div>

                <div className="pt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs md:text-sm text-[#525252]">
                  <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                    <Check className="w-3.5 h-3.5 text-[#0A0A0A]" strokeWidth={2.5} />
                    Editor visual
                  </span>
                  <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                    <Check className="w-3.5 h-3.5 text-[#0A0A0A]" strokeWidth={2.5} />
                    Troca de checkout
                  </span>
                  <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                    <Check className="w-3.5 h-3.5 text-[#0A0A0A]" strokeWidth={2.5} />
                    Download em ZIP
                  </span>
                </div>
              </div>

              {/* Direita: Mockup interativo da janela do editor */}
              <div className="lg:col-span-6">
                <div className="bg-[#FAFAFA] border border-[#E5E5E5] rounded-2xl p-5 shadow-[0_24px_60px_-24px_rgba(10,10,10,0.12)]">
                  {/* Topo da janela */}
                  <div className="flex items-center justify-between mb-4 px-1">
                    <div className="flex items-center gap-1.5" aria-hidden="true">
                      <span className="w-2.5 h-2.5 rounded-full bg-[#0A0A0A]" />
                      <span className="w-2.5 h-2.5 rounded-full bg-[#A3A3A3]" />
                      <span className="w-2.5 h-2.5 rounded-full bg-[#E5E5E5]" />
                    </div>
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wider uppercase text-[#0A0A0A] border border-[#E5E5E5] bg-white px-2.5 py-1 rounded-md">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#0A0A0A]" aria-hidden="true" />
                      Editor ativo
                    </span>
                  </div>

                  {/* Janela interna do navegador */}
                  <div className="bg-white border border-[#E5E5E5] rounded-xl overflow-hidden">
                    <div className="px-4 py-2.5 border-b border-[#E5E5E5] flex items-center gap-2 text-xs font-mono text-[#525252] bg-[#FAFAFA]">
                      <Globe className="w-3.5 h-3.5 text-[#0A0A0A] shrink-0" strokeWidth={1.75} />
                      <span className="truncate">pagina-de-vendas / editor visual</span>
                    </div>

                    <div className="p-5 md:p-6 space-y-4">
                      <div className="h-1.5 w-14 rounded-full bg-[#0A0A0A]" aria-hidden="true" />

                      <h3 className="font-display text-lg md:text-xl font-bold leading-snug tracking-tight text-[#0A0A0A] transition-opacity duration-200">
                        {HEADLINE_SAMPLES[headlineIndex]}
                      </h3>

                      {showImageSlot ? (
                        <div className="rounded-lg border border-[#E5E5E5] overflow-hidden bg-[#F5F5F5] aspect-[16/7]">
                          <img
                            src="/src/assets/images/demo_sales_hero_1797893393682.jpg"
                            alt="Prévia visual da página editada"
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        </div>
                      ) : (
                        <div className="space-y-2 py-1" aria-hidden="true">
                          <div className="h-2.5 w-full rounded bg-[#F5F5F5]" />
                          <div className="h-2.5 w-5/6 rounded bg-[#F5F5F5]" />
                          <div className="h-2.5 w-2/3 rounded bg-[#F5F5F5]" />
                        </div>
                      )}

                      <div className="pt-1 flex items-center justify-between gap-4">
                        <button
                          type="button"
                          onClick={onOpenWorkspace}
                          className={`px-5 py-2.5 rounded-lg text-sm font-semibold border transition-all duration-150 whitespace-nowrap shrink-0 ${BUTTON_STYLES[buttonStyleIndex].bg}`}
                        >
                          Comprar agora
                        </button>
                        <span className="text-[11px] font-mono text-[#525252] truncate">
                          {BUTTON_STYLES[buttonStyleIndex].label}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* 3 cards inferiores interativos */}
                  <div className="grid grid-cols-3 gap-3 mt-4">
                    <button
                      type="button"
                      onClick={() => handleToolClick('texto')}
                      className={`flex flex-col items-center justify-center gap-1.5 py-3 px-2 rounded-xl border text-xs font-medium transition-all duration-150 ${
                        activeTool === 'texto'
                          ? 'bg-[#0A0A0A] text-white border-[#0A0A0A]'
                          : 'bg-white text-[#525252] border-[#E5E5E5] hover:border-[#0A0A0A] hover:text-[#0A0A0A]'
                      }`}
                    >
                      <Type className="w-3.5 h-3.5" strokeWidth={1.75} />
                      <span>Texto</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleToolClick('imagem')}
                      className={`flex flex-col items-center justify-center gap-1.5 py-3 px-2 rounded-xl border text-xs font-medium transition-all duration-150 ${
                        activeTool === 'imagem'
                          ? 'bg-[#0A0A0A] text-white border-[#0A0A0A]'
                          : 'bg-white text-[#525252] border-[#E5E5E5] hover:border-[#0A0A0A] hover:text-[#0A0A0A]'
                      }`}
                    >
                      <ImageIcon className="w-3.5 h-3.5" strokeWidth={1.75} />
                      <span>Imagem</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleToolClick('cor')}
                      className={`flex flex-col items-center justify-center gap-1.5 py-3 px-2 rounded-xl border text-xs font-medium transition-all duration-150 ${
                        activeTool === 'cor'
                          ? 'bg-[#0A0A0A] text-white border-[#0A0A0A]'
                          : 'bg-white text-[#525252] border-[#E5E5E5] hover:border-[#0A0A0A] hover:text-[#0A0A0A]'
                      }`}
                    >
                      <Palette className="w-3.5 h-3.5" strokeWidth={1.75} />
                      <span>Cor</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Seção Recursos Essenciais (Grid 2x2) */}
        <section id="recursos" className="max-w-6xl mx-auto px-6 py-20 md:py-24">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-start">
            <div className="lg:col-span-5 space-y-4">
              <p className="text-xs font-semibold tracking-[0.14em] uppercase text-[#525252]">
                Recursos essenciais
              </p>
              <h2 className="font-display font-extrabold text-3xl md:text-4xl tracking-[-0.03em] leading-[1.12] text-[#0A0A0A]">
                Tudo o que você precisa. Nada além disso.
              </h2>
              <p className="text-[#525252] leading-relaxed max-w-sm">
                Um workspace focado em tirar sua página do original e deixá-la pronta para publicar
                no seu domínio.
              </p>
            </div>

            <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="p-6 rounded-xl border border-[#E5E5E5] bg-white hover:bg-[#FAFAFA] transition-colors space-y-4">
                <div className="w-10 h-10 rounded-lg border border-[#E5E5E5] bg-[#FAFAFA] flex items-center justify-center text-[#0A0A0A]">
                  <Globe className="w-4 h-4" strokeWidth={1.75} />
                </div>
                <div className="space-y-2">
                  <h3 className="font-display font-bold text-base text-[#0A0A0A]">
                    Clonagem completa
                  </h3>
                  <p className="text-sm text-[#525252] leading-relaxed">
                    Capture páginas públicas com imagens, ícones, fontes e estilos preservados em um
                    só fluxo.
                  </p>
                </div>
              </div>

              <div className="p-6 rounded-xl border border-[#E5E5E5] bg-white hover:bg-[#FAFAFA] transition-colors space-y-4">
                <div className="w-10 h-10 rounded-lg border border-[#E5E5E5] bg-[#FAFAFA] flex items-center justify-center text-[#0A0A0A]">
                  <Link2 className="w-4 h-4" strokeWidth={1.75} />
                </div>
                <div className="space-y-2">
                  <h3 className="font-display font-bold text-base text-[#0A0A0A]">
                    Checkout em 1 clique
                  </h3>
                  <p className="text-sm text-[#525252] leading-relaxed">
                    Detecte links de checkout e botões de redirecionamento e substitua todos de uma
                    vez, sem editar código.
                  </p>
                </div>
              </div>

              <div className="p-6 rounded-xl border border-[#E5E5E5] bg-white hover:bg-[#FAFAFA] transition-colors space-y-4">
                <div className="w-10 h-10 rounded-lg border border-[#E5E5E5] bg-[#FAFAFA] flex items-center justify-center text-[#0A0A0A]">
                  <Paintbrush className="w-4 h-4" strokeWidth={1.75} />
                </div>
                <div className="space-y-2">
                  <h3 className="font-display font-bold text-base text-[#0A0A0A]">
                    Editor visual intuitivo
                  </h3>
                  <p className="text-sm text-[#525252] leading-relaxed">
                    Altere textos, nomes, imagens, links e cores diretamente na prévia, com controle
                    sobre cada elemento.
                  </p>
                </div>
              </div>

              <div className="p-6 rounded-xl border border-[#E5E5E5] bg-white hover:bg-[#FAFAFA] transition-colors space-y-4">
                <div className="w-10 h-10 rounded-lg border border-[#E5E5E5] bg-[#FAFAFA] flex items-center justify-center text-[#0A0A0A]">
                  <Download className="w-4 h-4" strokeWidth={1.75} />
                </div>
                <div className="space-y-2">
                  <h3 className="font-display font-bold text-base text-[#0A0A0A]">
                    Exportação offline
                  </h3>
                  <p className="text-sm text-[#525252] leading-relaxed">
                    Baixe um pacote completo (HTML/ZIP) pronto para publicar no seu domínio sem
                    depender do site original.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Fluxo em 3 passos (barra horizontal) */}
        <section id="fluxo" className="max-w-6xl mx-auto px-6 pb-20">
          <div className="border border-[#E5E5E5] rounded-2xl bg-[#FAFAFA] grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-[#E5E5E5]">
            <div className="p-6 flex items-start gap-4">
              <span className="font-mono text-sm font-semibold text-[#0A0A0A] tabular-nums pt-0.5">
                01
              </span>
              <div className="space-y-1">
                <h3 className="font-display font-bold text-sm text-[#0A0A0A]">
                  Página capturada
                </h3>
                <p className="text-sm text-[#525252]">Estrutura e links identificados</p>
              </div>
            </div>

            <div className="p-6 flex items-start gap-4">
              <span className="font-mono text-sm font-semibold text-[#0A0A0A] tabular-nums pt-0.5">
                02
              </span>
              <div className="space-y-1">
                <h3 className="font-display font-bold text-sm text-[#0A0A0A]">
                  Edição liberada
                </h3>
                <p className="text-sm text-[#525252]">Textos, mídias, cores e checkouts</p>
              </div>
            </div>

            <div className="p-6 flex items-start gap-4">
              <span className="font-mono text-sm font-semibold text-[#0A0A0A] tabular-nums pt-0.5">
                03
              </span>
              <div className="space-y-1">
                <h3 className="font-display font-bold text-sm text-[#0A0A0A]">
                  Pronta para exportar
                </h3>
                <p className="text-sm text-[#525252]">Pacote offline para o seu domínio</p>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-[#E5E5E5] bg-white">
        <div className="max-w-6xl mx-auto px-6 py-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#525252]">
          <p>© 2026 ClonerX</p>
          <p className="inline-flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-[#0A0A0A]" strokeWidth={1.75} />
            Edição visual isolada e exportação offline sem código.
          </p>
        </div>
      </footer>
    </div>
  );
}
