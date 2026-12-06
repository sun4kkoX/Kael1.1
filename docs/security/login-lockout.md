# KAEL — bloqueio de tentativas de login

**Status:** implementação preparada na branch `kael/security-hardening-phase1`. Não considerar ativa em produção até aplicar a migration, configurar as variáveis secretas e validar os testes.

## Regra

- Dez falhas confirmadas de senha para o mesmo e-mail normalizado dentro de uma janela de uma hora ativam um bloqueio de uma hora.
- Cada requisição reserva atomicamente uma vaga antes de consultar o Supabase Auth; isso impede que chamadas simultâneas ultrapassem silenciosamente o limite.
- Somente credenciais inválidas incrementam a contagem. Limitações/indisponibilidade do provedor liberam a reserva sem contar como senha errada.
- Um login válido limpa o contador.
- O bloqueio é temporário; não altera `auth.users.banned_until`, não remove sessões existentes e não desativa a conta no Supabase Auth.
- As respostas de credenciais incorretas são genéricas e não revelam se o endereço está cadastrado.
- O banco armazena somente HMAC-SHA-256 do e-mail normalizado, nunca o e-mail, a senha ou o token.
- Reservas abandonadas são removidas após cinco minutos para recuperar solicitações interrompidas.
- A rota falha de forma fechada: se o armazenamento de bloqueio ou a configuração necessária estiver indisponível, o login retorna 503 em vez de ignorar a proteção.

## Configuração necessária

1. Aplicar `supabase/migrations/20261206200000_kael_login_lockout.sql` no ambiente de desenvolvimento primeiro.
2. Configurar no servidor Next.js:
   - `SUPABASE_SECRET_KEY`: chave secreta do projeto Supabase, sem prefixo `NEXT_PUBLIC_`.
   - `KAEL_LOGIN_RATE_LIMIT_SECRET`: segredo aleatório separado, com pelo menos 32 bytes. Gere um novo valor com `openssl rand -base64 48`.
3. Não colocar esses valores em arquivos versionados, no frontend, em logs ou em variáveis `NEXT_PUBLIC_*`.
4. Confirmar que a migration criou as duas RPCs (`kael_reserve_login_attempt` e `kael_complete_login_attempt`) e que apenas `service_role` tem permissão de execução.
5. Implantar esta branch no ambiente de preview e executar a matriz de testes abaixo antes de promover qualquer alteração.

## Matriz de teste

Usar uma conta de teste, nunca a conta administrativa real:

1. Uma senha incorreta: a API responde 401 com mensagem genérica.
2. Repetir até a nona falha: permanece 401.
3. Décima falha: responde 429 com `Retry-After` e `retry_after_seconds` próximos de 3600.
4. Nova tentativa durante o bloqueio: continua 429 e não consulta a autenticação por senha.
5. Após expirar uma hora: o login pode ser tentado novamente.
6. Login válido antes de atingir o limite: o contador é removido e as tentativas seguintes começam do zero.
7. E-mail inexistente: a resposta não permite enumerar contas.
8. Migration/RPC indisponível ou secret ausente: responde 503; nunca contorna o contador.
9. Tentar chamar as RPCs com chave publicável/usuário autenticado: deve ser negado.
10. Enviar JSON acima do limite, campos inválidos, Origin ausente ou de outro site: deve ser rejeitado.
11. Enviar dez logins errados em paralelo: no máximo dez autenticações podem ficar reservadas; novas solicitações recebem 429 curto enquanto as reservas são concluídas.
12. Simular erro 429/5xx do Supabase Auth: a reserva deve ser liberada sem somar falha de senha.

## Limitação adicional encontrada na revisão

A migration atual não possui rotina global de expurgo para `private.kael_login_attempts`. Ela remove reservas antigas apenas quando o mesmo identificador volta a tentar o login; a linha do contador pode permanecer indefinidamente. Como cada e-mail normalizado gera um identificador diferente, um atacante pode enviar muitas tentativas com endereços aleatórios e aumentar o tamanho da tabela.

**Bloqueador antes de produção:** adicionar expurgo global limitado e indexado, política de retenção documentada e proteção por IP/edge para impedir criação ilimitada de identificadores. Não aplicar a migration no ambiente público até essa proteção estar pronta e testada.

## Limitação importante

O bloqueio por identificador de conta pode ser abusado para causar negação temporária de acesso a outra pessoa que conheça o e-mail. A janela é limitada a uma hora e não revoga sessões. Para produção, combinar com rate limiting de borda/IP e CAPTCHA no Supabase Auth, monitorar eventos e fornecer recuperação/atendimento. Não aumentar o limite sem rever o risco de brute force.

## Política de plataforma Supabase

A Password Verification Hook nativa do Supabase não foi escolhida porque a documentação atual a lista somente nos planos Teams e Enterprise. A implementação desta branch usa uma rota de login no servidor e RPCs restritas a uma chave secreta, portanto não depende desse recurso de plano.

## Volta atrás

Desabilitar a rota customizada e restaurar o login de cliente somente depois de remover a configuração de bloqueio e analisar os contadores e reservas. Não apagar as tabelas de tentativas/reservas durante um incidente ativo. A migration deve ser revertida por uma migration nova, revisada e testada; não editar o histórico já aplicado.
