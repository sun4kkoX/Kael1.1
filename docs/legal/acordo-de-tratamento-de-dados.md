# Acordo de Tratamento de Dados Pessoais (DPA) — KAEL

**Minuta de trabalho para contratos B2B — versão 0.2 — 06/12/2026**
**Não assinar nem publicar sem preencher anexos, verificar fornecedores e obter revisão jurídica.**

Este documento é uma estrutura inicial de alocação de responsabilidades entre cliente empresarial e operadora da KAEL. Não é o texto das cláusulas-padrão contratuais da ANPD e não substitui a adoção integral do mecanismo de transferência internacional que vier a ser exigido no caso concreto.

## 1. Partes

**Controlador/Cliente:** [RAZÃO SOCIAL, CNPJ, ENDEREÇO E CONTATO].
**Operadora/Prestadora KAEL:** [RAZÃO SOCIAL, CNPJ, ENDEREÇO E CONTATO].
**Data de início:** [DATA].
**Contrato principal:** [IDENTIFICAR].

Os papéis devem ser confirmados por atividade. O cliente normalmente será controlador dos dados pessoais que decidir inserir em planilhas e documentos. A KAEL atuará como operadora somente quando tratar esses dados por conta e sob instruções do cliente. A KAEL poderá ser controladora independente para dados de conta, segurança, cobrança e relacionamento próprio, conforme a finalidade.

## 2. Objeto, natureza e finalidade

A KAEL tratará dados pessoais estritamente para fornecer as funcionalidades contratadas: autenticação dos usuários autorizados pelo cliente, recebimento e processamento de instruções e arquivos, leitura/importação/análise de planilhas CSV/XLSX e documentos PDF, geração de rascunhos e devolução de resultados.

A operadora não poderá determinar finalidades próprias para os dados do cliente nem utilizá-los para publicidade, venda, perfilamento ou treinamento próprio, salvo autorização válida, base legal independente e instrumento específico que não conflite com este DPA.

## 3. Instruções documentadas

As instruções serão o contrato principal, este DPA, as configurações do ambiente e instruções escritas emitidas por representantes autorizados do cliente. A KAEL deverá informar quando entender que uma instrução viola a legislação aplicável e poderá suspender a parte estritamente necessária até esclarecimento, de forma proporcional.

## 4. Categorias de titulares e dados

**Titulares possíveis:** usuários e empregados do cliente; clientes, consumidores, fornecedores e contatos comerciais do cliente; pessoas identificadas incidentalmente nos documentos enviados.

**Categorias possíveis:** nome, e-mail, telefone, cargo, dados comerciais, registros de transações, informações financeiras e outros dados presentes nas planilhas e PDFs enviados.

**Dados sensíveis:** [NÃO PERMITIR NO PRODUTO ATUAL SEM AVALIAÇÃO DE RISCO, BASE LEGAL, AUTORIZAÇÃO CONTRATUAL E CONTROLES ESPECÍFICOS].
**Dados de crianças/adolescentes:** [NÃO PERMITIR NO PRODUTO ATUAL SEM AVALIAÇÃO E CONTROLES ESPECÍFICOS].

O cliente deverá documentar a origem dos dados, as finalidades e as bases legais aplicáveis e fornecer as informações necessárias aos titulares.

## 5. Confidencialidade e segurança

As medidas preparadas na branch de revisão incluem autenticação e autorização server-side, proteção do limite de corpo de uploads, validação estrutural de XLSX e PDF, proteção contra arquivos comprimidos suspeitos e uma fundação de isolamento por tenant com RLS. Essas medidas ainda não devem ser tratadas como implantadas ou certificadas: dependem de revisão, aplicação das migrations, implantação e testes em ambiente controlado.


A KAEL deverá limitar o acesso ao pessoal autorizado, exigir deveres de confidencialidade, proteger credenciais e segredos, manter controles técnicos e administrativos proporcionais ao risco, corrigir vulnerabilidades e registrar e tratar incidentes.

Os controles específicos, evidências, auditorias e níveis de serviço deverão constar do Anexo II após auditoria da infraestrutura. Não prometer criptografia, certificação, prazo de resposta ou nível de disponibilidade sem evidência contratual/técnica.

## 6. Suboperadores

Suboperadores e fornecedores que podem participar do fluxo identificado nesta revisão:

| Fornecedor | Finalidade identificada | Localidade/pendência |
|---|---|---|
| Supabase | Autenticação e infraestrutura do projeto | Base principal em Ohio, EUA (`us-east-2`); revisar DPA, suboperadores e demais locais de processamento |
| Google Gemini API | Recebe instrução textual para planejamento de planilhas | Usar somente cota paga com Cloud Billing ativo para dados de clientes; confirmar DPA, logs, retenção e países de processamento |
| Hospedagem do frontend/backend | Execução da aplicação e APIs | Identificar provedor e região antes da assinatura |
| E-mail transacional | Confirmação de conta e recuperação de senha | Identificar provedor e região |

O Anexo I deve ser atualizado com razão social dos fornecedores, serviços utilizados, finalidade, país, categorias de dados, mecanismo de transferência e link do DPA/suboperadores. Mudanças deverão seguir o procedimento de aviso e oposição acordado entre as partes.

### Restrição de uso da Gemini API

A KAEL não encaminhará dados pessoais, sensíveis, confidenciais ou sigilosos de clientes por meio de serviços não pagos da Gemini API. Os termos adicionais da Google para serviços não pagos permitem o uso de prompts e respostas para melhoria de produtos e revisão humana. Para dados de clientes, a operação deverá utilizar a cota paga associada a um projeto Google Cloud com faturamento ativo, após confirmar o DPA, os suboperadores, as finalidades, a retenção limitada para segurança e os países de processamento/cache.

Se o status de cobrança ou as condições contratuais não puderem ser confirmados, o recurso de IA deverá ser desabilitado para conteúdo do cliente. O parâmetro `store=False` não substitui essas condições contratuais.

## 7. Atendimento aos titulares e solicitações

O cliente, como controlador dos dados que insere na Plataforma, será responsável por decidir e responder às solicitações dos titulares. A KAEL prestará assistência razoável, considerando os dados e recursos sob seu controle, sem responder em nome do cliente sem instrução.

O canal operacional deverá ser definido no contrato: **[CANAL DE PRIVACIDADE/SEGURANÇA]**.

## 8. Incidentes de segurança

A KAEL comunicará ao cliente, sem demora injustificada e no prazo contratual a definir, incidentes confirmados que afetem dados tratados por conta do cliente, com as informações disponíveis para apoiar a avaliação, mitigação e cumprimento das obrigações legais do controlador.

O processo deverá incluir ponto de contato 24x7 ou horário contratado, classificação, contenção, preservação de evidências, atualizações e relatório final. Prazos e responsabilidades deverão ser compatíveis com a regulamentação vigente da ANPD.

## 9. Retenção, devolução e eliminação

Ao terminar o serviço, os dados pessoais tratados por conta do cliente deverão ser devolvidos ou eliminados conforme instruções documentadas, ressalvadas obrigações legais e cópias de segurança que não possam ser eliminadas imediatamente, desde que isoladas e protegidas até o descarte no ciclo aplicável.

**Prazos e procedimento:** [DEFINIR após auditoria de arquivos temporários, logs, banco, backups, suporte e fornecedores]. Não assumir prazo até que a operação tenha sido testada.

## 10. Transferência internacional

Quando houver transferência internacional, as partes deverão identificar exportador/importador, países de destino, finalidades, duração, categorias de dados, suboperadores e medidas de segurança, e adotar mecanismo válido previsto no art. 33 da LGPD e na Resolução CD/ANPD nº 19/2024.

Quando as cláusulas-padrão contratuais da ANPD forem o mecanismo escolhido, o texto do Anexo II da Resolução deverá ser incorporado de forma integral e sem alteração, com os preenchimentos permitidos e a documentação exigida. Este DPA não substitui tal texto.

## 11. Auditoria e evidências

A KAEL deverá disponibilizar informações razoáveis para demonstrar o cumprimento deste DPA e permitir auditoria proporcional, com proteção de segredos comerciais, dados de outros clientes e segurança da infraestrutura. Escopo, frequência, custos, aviso prévio e tratamento de achados: [DEFINIR].

## 12. Responsabilidade e vigência

A responsabilidade de cada parte deverá seguir suas obrigações legais e contratuais, sem excluir deveres que a LGPD não permita afastar. Este DPA vigorará enquanto a KAEL tratar dados pessoais por conta do cliente e sobreviverá pelo tempo necessário às obrigações de confidencialidade, segurança, retenção e eliminação.

## Anexo I — Detalhes do tratamento (preencher por cliente)

- Objeto e duração: [PREENCHER]
- Finalidade(s): [PREENCHER]
- Natureza das operações: [PREENCHER]
- Categorias de titulares: [PREENCHER]
- Categorias de dados pessoais: [PREENCHER]
- Dados sensíveis: [SIM/NÃO; JUSTIFICAR E DEFINIR CONTROLES]
- Frequência: [PREENCHER]
- Sistemas e suboperadores: [PREENCHER]
- Países de armazenamento e acesso: [PREENCHER]
- Prazo de retenção e descarte: [PREENCHER]

## Anexo II — Medidas técnicas e organizacionais (não declarar até validar)

- Controle de acesso e autenticação: [EVIDÊNCIAS]
- Segregação entre clientes/tenants: [EVIDÊNCIAS]
- Criptografia em trânsito e em repouso: [EVIDÊNCIAS]
- Gestão de segredos e chaves: [EVIDÊNCIAS]
- Logs e monitoramento: [EVIDÊNCIAS E RETENÇÃO]
- Backup e recuperação: [EVIDÊNCIAS]
- Gestão de vulnerabilidades: [PROCESSO]
- Resposta a incidentes: [PROCESSO E CONTATOS]
- Exclusão e devolução: [TESTES E PRAZOS]

**Revisão obrigatória:** advogado com experiência em proteção de dados e contratos B2B; validar os contratos dos fornecedores e a transferência internacional antes de usar este modelo com clientes.
