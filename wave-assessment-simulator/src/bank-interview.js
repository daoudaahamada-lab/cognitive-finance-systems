// Interview bank: 3 slots x 3 variants. Context comes only from the profile given by the candidate.
const INTERVIEW = [
{ id: "I1a", slot: "I1", lp: ["CO", "HB"], q: "You currently work as a Data and AI consultant. Tell me about a time when a stakeholder asked for a specific solution and you recommended something different. What did you do, and what was the result?",
  tip: "Choisissez une mission réelle chez Wavestone où la demande initiale n'était pas le vrai besoin. Montrez comment vous l'avez découvert et comment vous avez fait accepter l'autre voie. Vérifiez ce que vous avez le droit de dire du client." },
{ id: "I1b", slot: "I1", lp: ["DD", "OW"], q: "You have worked on the deployment of multi-agent orchestration. Tell me about the most difficult problem you faced in that work. How did you find the root cause?",
  tip: "Prenez un seul problème et descendez dans le détail : symptôme, hypothèses écartées, cause, correction. Distinguez clairement ce que vous avez fait de ce que l'équipe a fait." },
{ id: "I1c", slot: "I1", lp: ["ET", "LC"], q: "Your consulting assignments have taken you into several large organisations. Describe a time when you had to earn the trust of a sceptical stakeholder. What did you do differently?",
  tip: "Choisissez une personne précise et un moment précis. Dites ce qui la rendait sceptique, ce que vous avez écouté ou reconnu, et le signe concret qui a montré que la confiance était là." },
{ id: "I2a", slot: "I2", lp: ["BA", "OW"], q: "You founded The Smart Aigency while working as a consultant. Tell me about an important decision you made there without having all the information you wanted. How did you decide?",
  tip: "Expliquez ce que vous saviez, ce qui manquait et pourquoi vous n'avez pas attendu. Dites si la décision était réversible. Si le résultat est mitigé, dites-le et ajoutez ce que vous en avez appris." },
{ id: "I2b", slot: "I2", lp: ["SR", "HS"], q: "Your company designs AI agents for wealth management advisers, who handle sensitive client information. Tell me about a specific choice you made to protect data or to limit what an agent could do.",
  tip: "Un choix concret suffit : une donnée exclue, une action soumise à validation humaine, un test. Reliez-le aux personnes protégées. C'est le pont le plus direct avec les guardrails de WAVE." },
{ id: "I2c", slot: "I2", lp: ["IS", "FR"], q: "As a founder, you have limited time and resources. Tell me about something you decided to simplify, to drop, or not to build. What happened next?",
  tip: "Nommez ce que vous avez retiré et le critère utilisé. Montrez ce que ce choix a rendu possible pour vos clients conseillers. Ne citez un gain que si vous pouvez le justifier." },
{ id: "I3a", slot: "I3", lp: ["DR", "CO"], q: "Before consulting, you were a Business Manager at Orange Business. Tell me about a commitment to a customer or a team that was at risk. What did you do to deliver it?",
  tip: "Précisez l'engagement, ce qui le menaçait et le moment où vous avez agi. Insistez sur vos arbitrages personnels plutôt que sur les efforts collectifs, puis donnez l'issue." },
{ id: "I3b", slot: "I3", lp: ["LC", "HD"], q: "You moved from a Business Manager role into Data and AI consulting. Tell me about a skill you had to learn quickly during that change. How did you go about it?",
  tip: "Choisissez une compétence précise et décrivez votre méthode : première étape, erreur, déclic, première utilisation réelle. Vos certifications Claude peuvent servir de preuve, pas de réponse complète." },
{ id: "I3c", slot: "I3", lp: ["CO", "TB"], q: "This role helps operations teams in many countries get value from AI. Tell me about one experience that has prepared you for it, and one thing you would still need to learn.",
  tip: "Une seule expérience, bien détaillée, vaut mieux qu'un résumé de CV. Pour le point à apprendre, soyez franc et donnez votre plan : l'univers des opérations logistiques est un choix crédible si c'est le cas." }
];
