require("dotenv").config();
const http = require("http");
const {
  Client,
  GatewayIntentBits,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  PermissionsBitField,
} = require("discord.js");

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMembers,
  ],
});

const PREFIX = "!";

client.once("ready", () => {
  console.log(`Boti u ndez me sukses si ${client.user.tag}`);
});

client.on("messageCreate", async (message) => {
  if (message.author.bot || !message.guild || !message.content.startsWith(PREFIX)) return;

  const args = message.content.slice(PREFIX.length).trim().split(/ +/);
  const command = args.shift().toLowerCase();

  // Komanda !ping
  if (command === "ping") {
    return message.reply(`Pong! Vonesa është **${client.ws.ping}ms**.`);
  }

  // Komanda !say <teksti>
  if (command === "say") {
    const text = args.join(" ");
    if (!text) return message.reply("Shkruaj tekstin pas komandës, p.sh. `!say Përshëndetje!`");

    const embed = new EmbedBuilder()
      .setDescription(text)
      .setColor(0x2b2d31)
      .setFooter({ text: `Dërguar nga ${message.author.tag}` });

    await message.delete().catch(() => {});
    return message.channel.send({ embeds: [embed] });
  }

  // Komanda !clear <numri 1-100>
  if (command === "clear") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageMessages)) {
      return message.reply("Nuk ke leje (`Manage Messages`) për të fshirë mesazhe.");
    }

    const amount = parseInt(args[0], 10);
    if (isNaN(amount) || amount < 1 || amount > 100) {
      return message.reply("Vendos një numër nga **1** deri në **100**, p.sh. `!clear 10`.");
    }

    const deleted = await message.channel.bulkDelete(amount, true);
    const reply = await message.channel.send(`U fshinë **${deleted.size}** mesazhe.`);
    setTimeout(() => reply.delete().catch(() => {}), 4000);
  }

  // Komanda !kick @përdoruesi [arsyeja]
  if (command === "kick") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.KickMembers)) {
      return message.reply("Nuk ke leje (`Kick Members`) për këtë komandë.");
    }

    const target = message.mentions.members.first();
    if (!target) return message.reply("Përmend një anëtar, p.sh. `!kick @user spam`.");
    if (!target.kickable) return message.reply("Nuk mund ta nxjerr këtë anëtar (kontrollo rolet).");

    const reason = args.slice(1).join(" ") || "Nuk u dha arsye";
    await target.kick(reason);

    const embed = new EmbedBuilder()
      .setTitle("Anëtar i nxjerrë (Kick)")
      .addFields(
        { name: "Përdoruesi", value: target.user.tag, inline: true },
        { name: "Moderatori", value: message.author.tag, inline: true },
        { name: "Arsyeja", value: reason }
      )
      .setColor(0xf59e0b);

    return message.channel.send({ embeds: [embed] });
  }

  // Komanda !ban @përdoruesi [arsyeja]
  if (command === "ban") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.BanMembers)) {
      return message.reply("Nuk ke leje (`Ban Members`) për këtë komandë.");
    }

    const target = message.mentions.members.first();
    if (!target) return message.reply("Përmend një anëtar, p.sh. `!ban @user rregullat`.");
    if (!target.bannable) return message.reply("Nuk mund t'i bëj ban këtij anëtari (kontrollo rolet).");

    const reason = args.slice(1).join(" ") || "Nuk u dha arsye";
    await target.ban({ reason });

    const embed = new EmbedBuilder()
      .setTitle("Anëtar i bllokuar (Ban)")
      .addFields(
        { name: "Përdoruesi", value: target.user.tag, inline: true },
        { name: "Moderatori", value: message.author.tag, inline: true },
        { name: "Arsyeja", value: reason }
      )
      .setColor(0xef4444);

    return message.channel.send({ embeds: [embed] });
  }

  // Komanda !ticket-panel -> krijon panelin me buton për hapjen e ticket-it
  if (command === "ticket-panel") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageChannels)) {
      return message.reply("Nuk ke leje (`Manage Channels`) për të vendosur panelin e ticket-eve.");
    }

    const embed = new EmbedBuilder()
      .setTitle("Qendra e Ndihmës / Tickets")
      .setDescription("Kliko butonin më poshtë për të hapur një ticket privat me stafin.")
      .setColor(0x5865f2);

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("open_ticket")
        .setLabel("Hap Ticket")
        .setStyle(ButtonStyle.Primary)
    );

    return message.channel.send({ embeds: [embed], components: [row] });
  }
});

// Menaxhimi i klikimeve te butonat (Hapje & Mbyllje Ticket)
client.on("interactionCreate", async (interaction) => {
  if (!interaction.isButton() || !interaction.guild) return;

  if (interaction.customId === "open_ticket") {
    const channelName = `ticket-${interaction.user.username.toLowerCase().replace(/[^a-z0-9]/g, "")}`;
    const existing = interaction.guild.channels.cache.find((c) => c.name === channelName);

    if (existing) {
      return interaction.reply({
        content: `Ke tashmë një ticket të hapur: ${existing}`,
        ephemeral: true,
      });
    }

    const ticketChannel = await interaction.guild.channels.create({
      name: channelName,
      type: ChannelType.GuildText,
      permissionOverwrites: [
        {
          id: interaction.guild.roles.everyone.id,
          deny: [PermissionsBitField.Flags.ViewChannel],
        },
        {
          id: interaction.user.id,
          allow: [
            PermissionsBitField.Flags.ViewChannel,
            PermissionsBitField.Flags.SendMessages,
            PermissionsBitField.Flags.ReadMessageHistory,
          ],
        },
        {
          id: client.user.id,
          allow: [
            PermissionsBitField.Flags.ViewChannel,
            PermissionsBitField.Flags.SendMessages,
            PermissionsBitField.Flags.ManageChannels,
          ],
        },
      ],
    });

    const closeRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("close_ticket")
        .setLabel("Mbyll Ticket")
        .setStyle(ButtonStyle.Danger)
    );

    await ticketChannel.send({
      content: `Përshëndetje ${interaction.user}, stafi do të përgjigjet së shpejti.`,
      components: [closeRow],
    });

    return interaction.reply({
      content: `Ticket-i u hap: ${ticketChannel}`,
      ephemeral: true,
    });
  }

  if (interaction.customId === "close_ticket") {
    await interaction.reply("Duke mbyllur ticket-in...");
    setTimeout(() => {
      interaction.channel.delete().catch(() => {});
    }, 1500);
  }
});

// Server i thjeshtë HTTP që Render ta mbajë Web Service aktiv
http
  .createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("ETR-Bot është aktiv!");
  })
  .listen(process.env.PORT || 3000, () => {
    console.log(`HTTP server duke dëgjuar në portën ${process.env.PORT || 3000}`);
  });

client.login(process.env.DISCORD_TOKEN);
