# KAEL — arquivo persistente de planilhas

## Estado

A implementação de persistência está no branch kael/frontend-glass-refresh-20261207. A migration 20261207212537_create_kael_document_archive.sql cria as tabelas de metadados/análises e o bucket privado kael-documents.

A migration depende das tabelas de tenant e da função private.has_org_role definidas pelas migrations anteriores. Não aplicar isoladamente e não executar db push contra produção sem revisar e aprovar toda a sequência pendente.

## Autenticação e tenant

Todos os endpoints exigem Authorization: Bearer <Supabase access token>. O backend valida o token com Supabase Auth e usa o mesmo token nas operações de leitura, upload no Storage e exclusão, mantendo RLS por usuário.

As gravações de metadados e snapshots usam uma chave privilegiada somente no servidor, configurada como SUPABASE_SECRET_KEY (ou SUPABASE_SERVICE_ROLE_KEY legado) no ambiente do FastAPI. Para a chave moderna sb_secret_..., o backend envia o valor exclusivamente no cabeçalho apikey; ela não é JWT e nunca deve ser enviada como Authorization: Bearer. Para a chave JWT antiga service_role, o backend mantém compatibilidade enviando apikey e Authorization: Bearer. Essa chave nunca pode estar em NEXT_PUBLIC_ nem no navegador. Os triggers do banco revalidam membership ativa, propriedade do objeto no Storage e estado do documento antes de aceitar as gravações.

O cliente pode enviar organization_id para selecionar uma organização ativa. Quando o usuário tem exatamente uma membership ativa, o backend pode resolver essa organização automaticamente. Sem organização ativa, ou havendo mais de uma sem seleção explícita, a API responde 409.

Nunca envie user_id, papel, status de membership ou uploaded_by como fonte de autorização. O backend deriva a conta da sessão validada e o banco reforça o isolamento com RLS.

## Endpoints

### Importar uma planilha

POST /api/spreadsheets/import

multipart/form-data:
- file: arquivo .csv ou .xlsx, máximo 10 MiB.
- organization_id: UUID opcional da organização ativa.

O backend primeiro valida e interpreta o arquivo. Depois calcula SHA-256, envia o original ao bucket privado e grava seus metadados no banco. O mesmo conteúdo é deduplicado por organização.

Resposta de sucesso inclui document_id, organization_id, stored: true e already_existed.

### Analisar uma planilha

POST /api/spreadsheets/analyze

Recebe o mesmo arquivo que foi importado, mais organization_id opcional. A API exige que o hash do arquivo corresponda a um documento já arquivado na organização escolhida.

Os cálculos determinísticos existentes são executados no backend. O resultado é gravado em public.kael_document_analyses e a resposta inclui document_id, analysis_id e analysis_saved: true.

Snapshots têm tamanho máximo de 3 MiB. O backend não substitui os valores de entrada por números inventados.

### Listar documentos arquivados

GET /api/documents?organization_id=<uuid>&limit=100&offset=0

organization_id é opcional quando existe apenas uma organização ativa. limit aceita de 1 a 200; offset de 0 a 200000.

Retorna documents e pagination (limit, offset, has_more). A resposta usa Cache-Control: no-store.

### Recuperar documento e última análise

GET /api/documents/{document_id}?organization_id=<uuid>

Retorna os metadados do documento e o snapshot de análise mais recente. A resposta usa Cache-Control: no-store.

### Excluir um documento

DELETE /api/documents/{document_id}?organization_id=<uuid>

O uploader pode excluir seu próprio arquivo. owner e admin podem excluir qualquer documento da organização.

O backend marca o registro como deleting, remove o objeto pela Storage API e por fim exclui o registro no banco. Os snapshots vinculados são removidos pelo ON DELETE CASCADE. Se a operação for interrompida após marcar o documento, uma nova tentativa pode retomar o processo.

### Excluir todos os documentos da organização

DELETE /api/documents?organization_id=<uuid>

Somente owner e admin podem executar esta operação. Ela apaga os documentos da organização selecionada, não outras organizações pertencentes ao mesmo usuário.

O conjunto de documentos é capturado no início da operação; arquivos enviados depois desse momento não entram na mesma solicitação. A exclusão de objetos usa o Storage API em lotes de até 1000. O volume máximo por operação é 200000 documentos.

## Estrutura do armazenamento

- public.kael_documents: metadados, tenant, uploader, nome/formato, tamanho, hash, caminho de Storage e estado de exclusão.
- public.kael_document_analyses: snapshots JSON de análises, com FK composta (document_id, organization_id).
- storage.buckets.id = kael-documents: bucket privado, com limite de 10 MiB e MIME types CSV/XLSX.

O caminho do objeto é:

{organization_id}/{uploaded_by}/{document_id}.{csv|xlsx}

O arquivo original não fica em coluna bytea do banco. Ele permanece no bucket privado; os resultados de análise ficam como snapshots JSONB.

## Permissões

- Usuário autenticado e membro ativo pode listar e recuperar documentos da própria organização.
- Usuário autenticado e membro ativo pode importar um arquivo na própria organização.
- Usuário autenticado e membro ativo pode criar um snapshot de análise para documento da própria organização.
- Uploader pode excluir o próprio documento.
- owner/admin podem excluir documentos de outros membros e executar exclusão em massa.
- O administrador global da plataforma não ganha acesso automático a tenants.
- As tabelas têm RLS ativada e FORCE ROW LEVEL SECURITY.
- Acesso ao Storage é limitado por bucket, organização e caminho do uploader.

## Respostas de erro esperadas

- 400: arquivo, UUID ou payload inválido.
- 401: token ausente ou sessão inválida.
- 403: sem membership/permissão para a operação.
- 409: organização não selecionada, documento não importado, operação de exclusão pendente ou conflito de conteúdo.
- 413: arquivo ou snapshot acima dos limites.
- 503: Supabase Auth, PostgREST ou Storage temporariamente indisponível.

## Próxima integração de interface

O frontend deverá:
1. Consultar GET /api/documents ao iniciar e quando trocar para uma área que precisa do histórico.
2. Consultar GET /api/documents/{id} para recuperar a última análise salva.
3. Usar document_id como identidade estável entre importação, análise e histórico.
4. Exibir a ação de apagar um arquivo somente conforme as permissões retornadas pelo backend ou pelo contexto seguro da organização.
5. Exibir “Apagar tudo” somente para owner/admin, exigindo confirmação explícita antes de chamar DELETE /api/documents.

A interface ainda não foi modificada nesta etapa.
