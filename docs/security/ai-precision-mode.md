# KAEL — modo de precisão para geração por IA

**Estado:** validação determinística preparada na branch `kael/security-hardening-phase1`. Não é prova matemática de que toda interpretação semântica está correta; é uma camada de rejeição conservadora após a saída estruturada do modelo.

## Regras verificadas no backend

1. A instrução original é a única fonte de contexto confiável para o plano.
2. Nomes de colunas precisam aparecer explicitamente no pedido; coluna adicional ou repetida faz o plano inteiro voltar para esclarecimento.
3. Valores de texto só são aceitos se o literal aparecer no pedido original.
4. Valores numéricos, moedas, percentuais e datas precisam aparecer associados explicitamente ao nome da coluna, por exemplo `Vendas: R$ 100,00` ou `Ano: 2026`. Um número citado em outra parte do pedido não autoriza seu uso em uma célula.
5. Fórmulas só são aceitas se a expressão estiver escrita no pedido e associada à coluna, por exemplo `Total: =B2*C2`. A IA não calcula nem inventa fórmulas nesta etapa.
6. Células vazias e strings em branco são convertidas para `null`/vazio; não se usa zero, N/A ou estimativa como substituto.
7. Linhas precisam ter exatamente a quantidade de células das colunas; são limitadas a 5.000 linhas, 100 colunas e 10 abas.
8. Perguntas e observações livres produzidas pelo modelo não são exibidas como fatos confiáveis. O backend devolve mensagens de esclarecimento determinísticas.
9. Título e nomes de abas não fundamentados são substituídos por rótulos neutros.
10. A interface executa uma segunda validação de formato e limites antes de exibir a prévia.

## Como o usuário deve informar valores

Para evitar associação ambígua, inclua valores como pares explícitos em linguagem natural ou numa lista:

- `Empresa: ACME`
- `Vendas: R$ 100,00`
- `Quantidade: 2`
- `Taxa: 5%`
- `Data: 06/12/2026`
- `Total: =B2*C2`

Se o pedido disser apenas que o relatório é de 2026 e pedir uma coluna Vendas, a IA não pode reutilizar 2026 como valor de Vendas.

## Testes

A suíte `backend/tests/test_gemini_service.py` cobre valores explícitos, empresas inventadas, valores numéricos sem origem, números citados em contexto não relacionado, colunas não solicitadas, fórmulas sem expressão explícita, associação de fórmula à coluna, linhas com dimensões erradas e perguntas/notas livres da IA.

## Limites

- A comparação de textos é lexical, com normalização de acentos e limites de palavra. Não entende todos os sinônimos ou relações semânticas; em caso de dúvida, deve perguntar.
- A associação de números e datas requer um rótulo explícito. Formatos complexos, tabelas em linguagem natural ambígua e valores implícitos devem ser esclarecidos, não inferidos.
- A validação não substitui conferência humana, testes de exportação ou validação de fórmulas numa planilha real.
- Instruções enviadas ao modelo não devem conter dados sigilosos enquanto a modalidade contratual do fornecedor de IA não estiver confirmada.

**Princípio:** quando não for possível provar a origem de uma coluna ou valor a partir do pedido, não preencher a célula.