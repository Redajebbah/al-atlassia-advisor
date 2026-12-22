# Réception des demandes du chatbot par e-mail

Quand un visiteur termine le chatbot, l'agence reçoit un e-mail récapitulatif
(type d'assurance, client, créneau de rappel, détails, boutons Appeler / WhatsApp).

## Fonctionnement

```
Navigateur (chatbot) ──POST /api/notify──▶ Fonction Vercel ──▶ Resend ──▶ aalatlassia@gmail.com
   données seulement                        validation, mise en forme,
                                            clé API, destinataire fixe
```

- Code : [`api/notify.ts`](api/notify.ts) (serveur) et [`src/lib/emailService.ts`](src/lib/emailService.ts) (navigateur).
- Le navigateur n'envoie que les réponses. Le destinataire, la clé API et le HTML de l'e-mail
  sont gérés par le serveur : personne ne peut utiliser le site pour envoyer des e-mails ailleurs.

## Sécurité

| Protection | Détail |
|---|---|
| Destinataire fixe | `NOTIFY_TO`, lu côté serveur uniquement |
| Clé API secrète | `RESEND_API_KEY`, jamais envoyée au navigateur |
| Origine | seules les pages du site (et ses préviews) peuvent appeler l'API |
| Validation | champs obligatoires, format du téléphone marocain, longueurs bornées, types d'assurance connus |
| Échappement | toutes les réponses sont échappées avant d'entrer dans le HTML |
| Anti-robot | champ piège `website` : rempli = ignoré sans envoi |
| Débit | 5 demandes / 10 min par adresse IP |
| Doublons | clé d'idempotence : « Réessayer » ne renvoie pas un second e-mail |
| Journaux | aucune donnée personnelle n'est journalisée |

## Mise en place (une seule fois)

### 1. Compte Resend
Créer un compte sur [resend.com](https://resend.com) (offre gratuite : 3 000 e-mails/mois, 100/jour).

### 2. Vérifier le domaine `alatlassiaassurances.com`
Resend > **Domains** > **Add Domain** > `alatlassiaassurances.com`, région au choix.
Resend affiche des enregistrements DNS (DKIM, SPF du sous-domaine `send`, éventuellement DMARC).
Les ajouter chez **Namecheap** > Domain List > Manage > **Advanced DNS**, puis cliquer **Verify** dans Resend.

> Ces enregistrements portent sur des sous-domaines (`resend._domainkey`, `send`) :
> la redirection e-mail actuelle du domaine n'est pas modifiée.

### 3. Clé API
Resend > **API Keys** > **Create API Key**, permission **Sending access**, domaine `alatlassiaassurances.com`.

### 4. Variables Vercel
Projet `al-atlassia-advisor` > **Settings** > **Environment Variables** (Production et Preview) :

| Nom | Valeur |
|---|---|
| `RESEND_API_KEY` | la clé créée à l'étape 3 |
| `NOTIFY_TO` | `aalatlassia@gmail.com` |
| `NOTIFY_FROM` | `Chatbot Al Atlassia <notifications@alatlassiaassurances.com>` |

Puis **Deployments** > **Redeploy**.

### 5. Nettoyage
Supprimer les anciennes variables qui ne servent plus : `VITE_WEB3FORMS_KEY`,
`VITE_RECEIVING_EMAIL`, `VITE_EMAILJS_*`, `SENDGRID_API_KEY`, `SENDER_EMAIL`.

## Vérifier
Faire une demande complète dans le chatbot : l'écran final doit afficher
« Votre demande a été envoyée » et l'e-mail arrive dans la boîte de `NOTIFY_TO`.
En cas d'échec, le client voit « Réessayer » et un lien WhatsApp, et le journal de la fonction
dans Vercel (Logs) indique la cause (`[notify] …`).
