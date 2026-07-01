import express from 'express';
import http from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import { PrismaClient } from '@prisma/client';

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static('public'));

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*", methods: ["GET", "POST"] }
});

// Initialisation de la connexion à la base de données
const prisma = new PrismaClient();

io.on('connection', (socket) => {
  console.log(`[+] Nouvelle connexion : ${socket.id}`);

  // --- REJOINDRE UN SALON & CHARGER L'HISTORIQUE ---
  socket.on('join_room', async (roomName) => {
    
    // On quitte les anciens salons pour ne pas recevoir les messages des autres rooms
    socket.rooms.forEach(room => {
      if (room !== socket.id) socket.leave(room);
    });
    
    socket.join(roomName);
    console.log(`User ${socket.id} a rejoint le salon : ${roomName}`);

    // On demande à Prisma d'aller chercher l'historique de ce salon précis
    const historique = await prisma.message.findMany({
      where: { room: roomName },
      orderBy: { createdAt: 'asc' }, // asc = du plus ancien au plus récent
      take: 50 // On ne prend que les 50 derniers pour ne pas faire exploser la mémoire
    });

    // On envoie cet historique UNIQUEMENT à la personne qui vient de se connecter
    socket.emit('room_history', historique);
  });

  // --- RECEVOIR ET SAUVEGARDER UN NOUVEAU MESSAGE ---
  socket.on('send_message', async (data) => {
    
    // 1. On sauvegarde le message (et l'image s'il y en a une !)
    const messageSauvegarde = await prisma.message.create({
      data: {
        room: data.room,
        pseudo: data.pseudo,
        text: data.text,
        imageUrl: data.imageUrl || null, // <-- AJOUT DE L'IMAGE ICI
        avatar: data.avatar || "https://api.dicebear.com/7.x/bottts/svg?seed=" + data.pseudo
      }
    });

    console.log(`[${messageSauvegarde.room}] ${messageSauvegarde.pseudo} enregistré en BDD.`);
    
    // 2. On diffuse le message sauvegardé en direct dans le salon concerné
    io.to(data.room).emit('receive_message', {
      id: messageSauvegarde.id,
      pseudo: messageSauvegarde.pseudo,
      text: messageSauvegarde.text,
      imageUrl: messageSauvegarde.imageUrl, // <-- ET ON LA RENVOIE ICI
      avatar: messageSauvegarde.avatar,
      timestamp: messageSauvegarde.createdAt.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
    });

    // Si c'est un salon secret (qui commence par DM-), on avertit tout le monde.
    if (data.room.startsWith('DM-')) {
      io.emit('dm_notification', {
        room: data.room,
        sender: messageSauvegarde.pseudo
      });
    }
  });

  // --- GESTION DU "EN TRAIN D'ÉCRIRE" (Remis à la bonne place !) ---
  socket.on('typing', (data) => {
    socket.to(data.room).emit('user_typing', { pseudo: data.pseudo, room: data.room });
  });

  socket.on('stop_typing', (data) => {
    socket.to(data.room).emit('user_stopped_typing', { pseudo: data.pseudo, room: data.room });
  });

  // --- ÉDITER UN MESSAGE ---
  socket.on('edit_message', async (data) => {
    try {
      const messageModifie = await prisma.message.update({
        where: { id: data.id },
        data: { 
          text: data.text,
          isEdited: true 
        }
      });
      
      io.to(data.room).emit('message_edited', {
        id: messageModifie.id,
        text: messageModifie.text
      });
    } catch (error) {
      console.error("Erreur lors de la modification :", error);
    }
  });

  // --- SUPPRIMER UN MESSAGE ---
  socket.on('delete_message', async (data) => {
    try {
      // 1. On efface le message de la base SQLite
      await prisma.message.delete({
        where: { id: data.id }
      });
      
      // 2. On ordonne à tous les écrans du salon de faire disparaître ce message
      io.to(data.room).emit('message_deleted', { id: data.id });
    } catch (error) {
      console.error("Erreur lors de la suppression :", error);
    }
  });

  socket.on('disconnect', () => {
    console.log(`[-] Déconnexion : ${socket.id}`);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Serveur actif sur le port ${PORT}`);
});