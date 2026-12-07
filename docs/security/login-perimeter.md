# KAEL — proteção de perímetro do login

**Estado:** requisito operacional antes de expor o endpoint de login ao público.

## Proteção em camadas

O Lockout no PostgreSQL limita falhas confirmadas por identificador HMAC de conta e mantém reservas atômicas para evitar que requisições paralelas ultrapassem o limite por conta. Ele não substitui uma proteção de perímetro: um atacante pode distribuir tentativas entre muitos e-mails ou endereços de origem diferentes.

Antes de produção, aplicar no firewall/WAF da hospedagem uma regra específica para:

- caminho: `/api/auth/login`;
- método: `POST`;
- chave de contagem: endereço IP de origem fornecido pelo provedor, não um IP arbitrário informado no corpo ou por cabeçalho controlado pelo usuário;
- ação inicial: `log`, observar tráfego legítimo e falsos positivos;
- ação posterior: rate limit/challenge/deny com resposta adequada, calibrada com tráfego real e com redes compartilhadas (família, empresa, operadora móvel).

A regra não deve bloquear indiscriminadamente todo o domínio, pois isso poderia afetar outras rotas e clientes legítimos.

## Endereço IP confiável

O backend não deve confiar em `X-Forwarded-For` vindo diretamente de um cliente. Em deployments Vercel, a documentação informa que a plataforma sobrescreve esse cabeçalho com o IP do cliente para prevenir spoofing. Em outras hospedagens ou arquiteturas com proxy próprio, confiar somente no cabeçalho que o proxy de borda confiável define ou sanitiza.

O Lockout de aplicação não interpreta cabeçalhos de IP por conta própria nesta etapa; o limite por IP deve ficar na camada de perímetro até que exista uma arquitetura distribuída e testável para esse dado.

## Estado do ambiente KAEL

Na revisão de 06/12/2026, o time Vercel conectado apresentou somente o projeto temporário `kael-db-validation`; nenhum projeto de produção KAEL foi identificado para receber uma regra WAF. Portanto, nenhuma regra de firewall foi aplicada ou alterada nesta remediação.

Quando o projeto Vercel correto estiver ligado, configurar e validar a regra no projeto e ambiente corretos. Conferir plano, limites, preço e observabilidade no painel antes de publicar. Fazer primeiro a observação em modo log, testar o login a partir de redes móveis e Wi-Fi compartilhado e só então ativar o bloqueio.

## Critério de aceite

- limite de IP no edge ativo para `POST /api/auth/login`;
- limite por conta HMAC continua ativo no banco;
- teste de múltiplos endereços de conta não permite contornar o limite por IP;
- login legítimo de usuários em IP compartilhado não é bloqueado indevidamente;
- eventos e respostas 429 ficam observáveis sem registrar senha, e-mail em texto claro ou tokens;
- regra aplicada apenas ao projeto e domínio KAEL corretos.
