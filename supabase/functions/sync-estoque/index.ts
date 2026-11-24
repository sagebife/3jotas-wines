import { serve } from "https://deno.land/std@0.177.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.7.1"

const PARTNER_URL = "https://blending-wines-turista.vercel.app/lista.json"
const PARTNER_BASE_URL = "https://blending-wines-turista.vercel.app/"

// Ajuste aqui se quiser aplicar margem ou conversão automática (ex.: 1.0 = sem alteração)
const MULTIPLICADOR_ARS = 1.0
const MULTIPLICADOR_BRL = 1.0
// Taxa de referência caso o JSON não envie 'brl' (ex.: 13000 / 290 ≈ 44.83)
const TAXA_ARS_POR_BRL = 290

function resolverImagem(foto: unknown): string | null {
  if (typeof foto !== "string" || !foto.trim()) return null
  const limpa = foto.trim()
  if (limpa.startsWith("http://") || limpa.startsWith("https://")) {
    return limpa
  }
  return `${PARTNER_BASE_URL}${limpa.replace(/^\/+/, "")}`
}

serve(async (_req) => {
  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? ""
    const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
    const supabase = createClient(supabaseUrl, supabaseKey)

    const response = await fetch(PARTNER_URL, { cache: "no-store" })
    if (!response.ok) {
      throw new Error(`Falha ao buscar lista.json: HTTP ${response.status}`)
    }

    const dados = await response.json()
    let sincronizados = 0
    let ignorados = 0

    for (const bodegaItem of dados.bodegas ?? []) {
      const nomeBodega = String(bodegaItem.nombre ?? bodegaItem.bodega ?? "Sem Bodega").trim()

      for (const vinho of bodegaItem.vinos ?? []) {
        const nomeDoVinho = String(vinho.rotulo ?? vinho.nome ?? "").trim()
        if (!nomeDoVinho) {
          ignorados++
          continue
        }

        const precoArsRaw = vinho.botella
        const precoBrlRaw = vinho.brl
        const maxEstoque = vinho.max

        const semPreco =
          precoArsRaw === null ||
          precoArsRaw === undefined ||
          Number(precoArsRaw) <= 0

        const semEstoqueMax =
          maxEstoque !== undefined &&
          maxEstoque !== null &&
          Number(maxEstoque) <= 0

        const emEstoque = !(
          vinho.agotado === true ||
          vinho.consultar === true ||
          semPreco ||
          semEstoqueMax
        )

        let brlFinal = 0
        if (
          precoBrlRaw !== null &&
          precoBrlRaw !== undefined &&
          !Number.isNaN(Number(precoBrlRaw)) &&
          Number(precoBrlRaw) > 0
        ) {
          brlFinal = Number((Number(precoBrlRaw) * MULTIPLICADOR_BRL).toFixed(2))
        } else if (
          precoArsRaw !== null &&
          precoArsRaw !== undefined &&
          !Number.isNaN(Number(precoArsRaw)) &&
          Number(precoArsRaw) > 0
        ) {
          brlFinal = Number(((Number(precoArsRaw) / TAXA_ARS_POR_BRL) * MULTIPLICADOR_BRL).toFixed(2))
        }

        const arsFinal =
          precoArsRaw !== null &&
          precoArsRaw !== undefined &&
          !Number.isNaN(Number(precoArsRaw)) &&
          Number(precoArsRaw) > 0
            ? Number((Number(precoArsRaw) * MULTIPLICADOR_ARS).toFixed(2))
            : 0

        const payload: Record<string, unknown> = {
          bodega: nomeBodega,
          nome: nomeDoVinho,
          ativo: emEstoque,
          brl: brlFinal,
          ars: arsFinal,
        }

        const imgUrl = resolverImagem(vinho.foto)
        if (imgUrl) {
          payload.img_url = imgUrl
        }

        const { error } = await supabase
          .from("vinhos")
          .upsert(payload, { onConflict: "nome" })

        if (error) {
          throw new Error(`Erro ao sincronizar "${nomeDoVinho}": ${error.message}`)
        }

        sincronizados++
      }
    }

    return new Response(
      JSON.stringify({
        sucesso: true,
        atualizado_em: dados.stock_al ?? dados.actualizada ?? null,
        mensagem: `Sincronização concluída! ${sincronizados} vinhos processados (${ignorados} ignorados).`,
      }),
      { headers: { "Content-Type": "application/json" } },
    )
  } catch (error) {
    return new Response(
      JSON.stringify({ sucesso: false, erro: (error as Error).message }),
      { headers: { "Content-Type": "application/json" }, status: 500 },
    )
  }
})