# KAEL — segurança de arquivos enviados

**Estado:** controles preparados na branch `kael/security-hardening-phase1`. Não considerar ativos no ambiente publicado até merge, deploy e validação operacional.

## Fluxo atualmente observado

- O frontend envia CSV/XLSX pelo proxy Next.js, que valida mesma origem, sessão Supabase, exatamente um arquivo e tamanho máximo de requisição.
- O FastAPI valida o token Supabase novamente antes de processar.
- O backend lê o upload com limite de 10 MiB e fecha o objeto `UploadFile` no bloco `finally`.
- Os endpoints atuais processam os arquivos e retornam conteúdo; não foi identificada persistência em bucket Supabase Storage nem em tabela própria.
- O processamento não equivale a armazenamento permanente nem prova eliminação imediata dos arquivos temporários, buffers, logs ou cópias na infraestrutura de hospedagem.

## Limites implementados na branch

| Controle | Limite / comportamento |
|---|---|
| CSV/XLSX | 10 MiB por arquivo |
| Corpo multipart | 10 MiB + 64 KiB de overhead |
| Linhas por aba | 5.000 |
| Colunas por arquivo/aba | 100 |
| Abas XLSX | 10 |
| Componentes ZIP XLSX | 2.000 |
| Tamanho descompactado total XLSX | 64 MiB |
| Tamanho individual de componente XLSX | 32 MiB |
| Razão de compressão suspeita | acima de 200:1 para componentes maiores que 1 MiB é rejeitada |
| PDF | 10 MiB, 100 páginas, no máximo 1.000.000 de caracteres extraídos |
| Objetos PDF | limite de 25.000 objetos |
| Corpo do planejador IA | 32 KiB |

## Validação de CSV e XLSX

Antes da leitura com pandas/openpyxl:

- validar extensão permitida e conteúdo não vazio;
- detectar cabeçalho CSV, rejeitar mais de 100 colunas e limitar o tamanho de campos;
- abrir XLSX somente como contêiner ZIP, verificar integridade e componentes obrigatórios do formato OOXML;
- recusar caminhos ZIP inválidos, entradas duplicadas, entradas criptografadas e métodos de compressão não permitidos;
- limitar componentes, tamanho expandido e razão de compressão para mitigar ZIP bombs;
- bloquear macros/VBA, links externos, objetos incorporados, ActiveX e folhas de macro/diálogo;
- usar openpyxl em modo somente leitura, dados calculados em cache (data_only) e defusedxml para reduzir risco de XML malicioso.

O bloqueio de macros e objetos incorporados é deliberadamente restritivo: se clientes precisarem de conteúdo XLSM, OLE ou links externos no futuro, esse suporte deve passar por avaliação de risco separada, sem remover as validações silenciosamente.

## Validação de PDF

- exigir extensão .pdf e assinatura de arquivo PDF;
- usar parsing estrito para rejeitar estruturas malformadas;
- limitar páginas, objetos e texto extraído;
- detectar PDFs protegidos por senha e não tentar quebrar criptografia;
- fechar o upload ao terminar o processamento.

O código não afirma que PDFs foram submetidos a antivírus, CDR ou sandbox externo. Não há integração de malware scanning atualmente.

## Segurança e autorização

- As rotas são acessíveis somente com sessão autenticada; o backend confirma novamente o JWT.
- Os proxies Next.js validam mesma origem antes de ler o conteúdo enviado.
- O backend impõe limite real de bytes no corpo antes de interpretar multipart/form-data; não confia apenas no cabeçalho Content-Length.
- O backend está configurado para aceitar HTTPS em ambientes de produção.
- Os resultados são enviados sem cache HTTP compartilhado.

## Armazenamento e exclusão

O projeto Supabase conectado não possui bucket de Storage para uploads da KAEL e as rotas revisadas não gravam arquivos em tabela própria. A proteção desta etapa é de validação e processamento temporário, não de armazenamento seguro de objetos.

Antes de criar Storage para documentos de clientes:
1. criar buckets privados, sem acesso público;
2. definir nomes de objeto com identificador de organização e usuário, sem confiar em caminho fornecido pelo cliente;
3. escrever políticas de Storage RLS que validem membership ativa no tenant correspondente;
4. limitar MIME type e tamanho no bucket e validar assinatura real do conteúdo no backend;
5. gerar URLs assinadas curtas somente após autorização server-side;
6. definir retenção, exclusão, backups, versionamento, logs e resposta a incidentes;
7. testar tentativas de ler, sobrescrever e excluir objetos de outro tenant.

Não foi criado bucket nesta revisão porque o produto atual não persiste uploads. Criar armazenamento agora sem o fluxo multiempresa efetivamente aplicado seria prematuro.

## Testes preparados/executados

- [x] Testes unitários para CSV/XLSX válidos, extensões inválidas, excesso de colunas, macros, links externos, componentes comprimidos suspeitos e ZIP inválido.
- [x] Teste de endpoint FastAPI para rejeitar um corpo acima do limite com HTTP 413.
- [x] CI atual passou no HEAD revisado.
- [ ] Teste de integração de upload no domínio de preview usando Supabase Auth real.
- [ ] Teste de memória/tempo de CPU com arquivos grandes dentro do limite.
- [ ] Teste de concorrência e cancelamento de uploads.
- [ ] Teste de storage RLS quando a KAEL passar a persistir objetos.

## Limitações explícitas

- Não existe antivírus, CDR, sandbox de arquivos ou OCR nesta implementação.
- O limite de tamanho reduz, mas não elimina risco de processamento custoso; quotas por usuário/IP e rate limiting de borda ainda são necessários antes de abrir upload publicamente.
- Arquivos não são armazenados em bucket da KAEL atualmente. Não prometer retenção zero sem auditar temporários, logs e provedores.
- Os controles desta branch não substituem execução em ambiente real nem pentest independente.
