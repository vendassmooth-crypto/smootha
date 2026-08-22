const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const store = require('./store');
const { shopPanelEmbed, categoryEmbed, categoryPanelComponents } = require('./embeds');
const { buildPanelEmbed, buildPanelRows } = require('./painel');

let refreshTimer = null;
let client = null;

/**
 * Liga o sistema de auto-atualização: sempre que algo mudar na config
 * (Pix, categorias, produtos, estoque, personalização) ou em um pedido,
 * os painéis fixados (!vender e !painel) são atualizados automaticamente,
 * no máximo 1 vez por segundo (evita rate limit do Discord).
 */
function initAutoRefresh(discordClient) {
  client = discordClient;
  store.emitter.on('change', () => {
    if (refreshTimer) return; // já tem uma atualização agendada, aguarda
    refreshTimer = setTimeout(async () => {
      refreshTimer = null;
      await refreshAllPanels();
    }, 1000);
  });
}

async function refreshAllPanels() {
  const panels = store.listLivePanels();
  for (const panel of panels) {
    try {
      const channel = await client.channels.fetch(panel.channelId);
      const message = await channel.messages.fetch(panel.messageId);

      if (panel.kind === 'vendor') {
        const embed = shopPanelEmbed();
        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId('shop_open').setLabel('🛒 Comprar').setStyle(ButtonStyle.Success)
        );
        await message.edit({ embeds: [embed], components: [row] });
      } else if (panel.kind === 'admin') {
        await message.edit({ embeds: [buildPanelEmbed()], components: buildPanelRows() });
      } else if (panel.kind === 'category') {
        const cat = store.getCategory(panel.catId);
        if (!cat) {
          store.removeLivePanel(panel.messageId);
          continue;
        }
        await message.edit({ embeds: [categoryEmbed(cat)], components: categoryPanelComponents(panel.catId) });
      }
    } catch (err) {
      // mensagem apagada ou canal inacessível — remove da lista de painéis ao vivo
      store.removeLivePanel(panel.messageId);
    }
  }
}

module.exports = { initAutoRefresh, refreshAllPanels };
