# Pacote jurídico e privacidade — KAEL

**Status: rascunhos internos para revisão. Não publicar nem apresentar como políticas finais.**
**Revisão técnica de referência:** 06/12/2026
**Branch de revisão:** `kael/security-hardening-phase1` (PR em rascunho; não mesclada nem publicada)

Este diretório reúne minutas e pendências para preparar a KAEL para operação B2B no Brasil. Os documentos foram redigidos a partir do código revisado e de informações verificadas no projeto. Eles não substituem análise de advogado nem confirmam, por si só, conformidade com a LGPD.

## Documentos

- [Política de Privacidade](./politica-de-privacidade.md)
- [Termos de Uso](./termos-de-uso.md)
- [Política de Cookies](./politica-de-cookies.md)
- [Acordo de Tratamento de Dados (DPA)](./acordo-de-tratamento-de-dados.md)
- [Pendências para publicação e lançamento](./pendencias-para-publicacao.md)
- [Política de Segurança da Informação — minuta interna](./politica-de-seguranca-da-informacao.md)

## Fatos técnicos confirmados nesta revisão

1. O cadastro coleta nome completo, nome da empresa, e-mail e senha. A autenticação é feita pelo Supabase Auth.
2. O frontend usa `@supabase/ssr` e cookies para manter/atualizar a sessão. A preferência visual usa `localStorage` com a chave `kael-v2-theme`; isso não é cookie.
3. Há endpoints autenticados para envio e análise de planilhas CSV/XLSX (limite de 10 MB) e PDFs (limite definido no backend). Os arquivos são encaminhados ao backend para processamento.
4. Não foi encontrado, nos arquivos revisados, código de persistência dos arquivos enviados em uma tabela própria ou bucket da KAEL. Isso **não** permite prometer eliminação imediata: hospedagem, arquivos temporários, logs, backups e retenção da infraestrutura ainda precisam ser auditados.
5. A instrução enviada para planejar uma planilha é encaminhada do backend à API Gemini. O fluxo revisado envia a instrução textual; os endpoints de importação/análise de arquivos não encaminham esses arquivos à mesma chamada Gemini.
6. O projeto Supabase está na região `us-east-2` (Ohio, Estados Unidos). A região da base principal não descreve, sozinha, todos os locais de processamento de fornecedores.
7. Não foram encontrados scripts de analytics/marketing, ferramenta de publicidade, checkout/pagamento ou embeds externos nos arquivos de frontend revisados. Isso deve ser revalidado antes de instalar qualquer fornecedor.
8. A tela principal ainda identifica seus indicadores e conversas como demonstração. Não publicar números demonstrativos como resultados reais.
9. O primeiro slot da allowlist global `private.platform_admins` foi associado à conta Criador indicada pelo proprietário; o segundo permanece vazio. Isso não concede acesso automático aos dados de empresas clientes.
10. Uma migration multiempresa com organizações, memberships, funções e políticas RLS foi preparada nesta branch, junto com testes pgTAP; ainda não foi aplicada ao banco Supabase conectado nem validada em ambiente de teste.
11. A branch adiciona pré-validação de XLSX/CSV/PDF e limites de requisição; as proteções não devem ser descritas como ativas no produto publicado até o merge, deploy e teste operacional.
12. A validação determinística do plano de planilha compara nomes de colunas, valores e fórmulas gerados com o pedido original e devolve esclarecimento quando encontra dados não fundamentados. O comportamento ainda precisa passar nos testes da branch.
13. O lockout de login está implementado na branch, mas depende da migration e de segredos server-only antes de ser ativado.

## Regra para publicação

Não criar rotas públicas para estes documentos nem exibir um banner de consentimento como se existisse rastreamento enquanto os dados de identidade, fornecedores, retenção, transferências e canal de privacidade não estiverem confirmados. Ao finalizar as informações pendentes, os documentos devem ser revisados juridicamente, publicados em URLs acessíveis e conectados ao cadastro/rodapé.

## Referências normativas e técnicas para revisão

- LGPD — Lei nº 13.709/2018: https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709.htm
- Resolução CD/ANPD nº 19/2024 (transferência internacional): https://www.gov.br/anpd/pt-br/acesso-a-informacao/institucional/atos-normativos/regulamentacoes_anpd/resolucao-cd-anpd-no-19-de-23-de-agosto-de-2024
- Guia da ANPD sobre cookies: https://www.gov.br/anpd/pt-br/centrais-de-conteudo/materiais-educativos-e-publicacoes/guia_orientativo_cookies_e_protecao_de_dados_pessoais
- Lei Brasileira de Inclusão, art. 63: https://planalto.gov.br/ccivil_03/_ato2015-2018/2015/lei/l13146.htm
- WCAG 2.2, critério 1.4.3: https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum
- Termos adicionais da Gemini API: https://ai.google.dev/gemini-api/terms
- DPA da Supabase: https://supabase.com/legal/customer-resources/data-processing-addendum
