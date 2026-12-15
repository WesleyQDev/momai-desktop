/**
 * MomAI Desktop UI strings for the six supported locales.
 * Unknown locales fall back to English; missing keys fall back en-US -> pt-BR.
 */
import { useCallback, useEffect, useState } from 'react'
import { getSDK } from 'momai:sdk'

const DEFAULT_LOCALE = 'en-US'

export const STRINGS = {
  'pt-BR': {
    'tips.1': 'Dica: peça em linguagem natural — "abre o Bloco de Notas e escreve minha lista".',
    'tips.2': 'Dica: restrinja o que pode ser automatizado em Programas permitidos.',
    'tips.3': 'Sabia que a execução para se outra janela roubar o foco? Dá para mudar em Segurança.',
    'tips.4': 'Cada clique e digitação vira um passo no replay — clique nas miniaturas para pular.',
    'tips.5': 'Sabia que os screenshots do replay ficam só no seu computador?',
    'tips.6': 'Os limites de passos e tempo evitam que uma automação fique presa.',
    'tips.7': 'Telas opacas, como canvas e jogos, não expõem botões — a MomAI avisa quando não dá para clicar.',
    'tips.8': 'Toda execução fica no Histórico com os passos, prontos para revisar.',
    'run.history': 'Histórico',
    'history.filter.all': 'Todas',
    'history.filter.active': 'Ativas',
    'history.filter.done': 'Concluídas',
    'history.filter.error': 'Com erro',
    'history.filter.empty': 'Nenhuma execução neste filtro',
    'run.noRuns': 'Nenhuma execução ainda. Peça no chat para automatizar algo no computador.',
    'run.noSteps': 'Nenhum passo registrado',
    'run.steps': 'passos',
    'run.stop': 'Parar',
    'run.stopping': 'Parando...',
    'run.stopped': 'Parada',
    'run.active': 'Em execução',
    'run.done': 'Concluída',
    'run.error': 'Com erro',
    'controls.back': 'Voltar',
    'controls.limits.open': 'Abrir Limites...',
    'controls.apps.open': 'Abrir Programas permitidos...',
    'controls.safety.open': 'Abrir Segurança...',
    'controls.limits.desc': 'Passos e tempo máximo por execução.',
    'controls.apps.desc': 'Quais programas podem ser automatizados.',
    'controls.safety.desc': 'Parada automática e replay visual.',
    'controls.group.limits': 'Limites',
    'controls.maxSteps': 'Passos por execução',
    'controls.maxMinutes': 'Tempo máximo (min)',
    'controls.limitsHint': 'A execução para sozinha ao bater no limite.',
    'controls.group.apps': 'Programas permitidos',
    'controls.allowlistHint': 'Vazio libera todos os programas.',
    'controls.group.safety': 'Segurança',
    'controls.safeStop': 'Parar se a janela trocar sozinha',
    'controls.safeStopHint': 'Para a execução se outra janela roubar o foco.',
    'controls.visuals': 'Gravar replay visual',
    'controls.visualsHint': 'Salva um screenshot por passo. Só neste computador.',
    'controls.save': 'Salvar',
    'controls.saved': 'Salvo',
    'card.openPage': 'Ver passo a passo',
    'card.opaqueHint': 'A última tela não expôs botões nem campos (canvas ou app sem acessibilidade).',
    'replay.title': 'Replay',
    'replay.empty': 'Sem screenshots neste run. Ligue "Gravar replay visual" nos controles.',
    'replay.play': 'Reproduzir',
    'replay.pause': 'Pausar',
    'replay.truncated': 'replay parcial: nem todos os passos couberam nas imagens',
    'common.loading': 'Carregando…',
    'common.loadError': 'Não foi possível carregar. Tente de novo.',
    'common.retry': 'Tentar de novo',
    'run.step': 'passo',
    'run.pending': 'Pendente',
    'run.statusUnknown': 'Status desconhecido',
    'run.stepsTruncated': 'Mostrando os últimos {shown} de {total} passos',
    'history.filter.stopped': 'Paradas',
    'replay.previous': 'Passo anterior',
    'replay.next': 'Próximo passo',
    'replay.frame': 'Screenshot do passo',
    'image.label': 'Imagem',
    'image.close': 'Fechar',
    'image.open': 'Ampliar imagem',
    'controls.saveError': 'Não foi possível salvar. Tente de novo.',
  },
  'en-US': {
    'tips.1': 'Tip: ask in plain language — "open Notepad and write my list".',
    'tips.2': 'Tip: restrict what can be automated in Allowed programs.',
    'tips.3': 'Did you know the run stops if another window steals focus? You can change that in Safety.',
    'tips.4': 'Every click and keystroke becomes a step in the replay — click the thumbnails to jump.',
    'tips.5': 'Did you know the replay screenshots stay only on your computer?',
    'tips.6': 'Step and time limits keep an automation from getting stuck.',
    'tips.7': 'Opaque screens such as canvas and games expose no buttons — MomAI tells you when it cannot click.',
    'tips.8': 'Every run is kept in History with its steps, ready to review.',
    'run.history': 'History',
    'history.filter.all': 'All',
    'history.filter.active': 'Active',
    'history.filter.done': 'Done',
    'history.filter.error': 'Errored',
    'history.filter.empty': 'No runs in this filter',
    'run.noRuns': 'No runs yet. Ask in chat to automate something on the computer.',
    'run.noSteps': 'No steps recorded',
    'run.steps': 'steps',
    'run.stop': 'Stop',
    'run.stopping': 'Stopping...',
    'run.stopped': 'Stopped',
    'run.active': 'Running',
    'run.done': 'Done',
    'run.error': 'Error',
    'controls.back': 'Back',
    'controls.limits.open': 'Open Limits...',
    'controls.apps.open': 'Open Allowed programs...',
    'controls.safety.open': 'Open Safety...',
    'controls.limits.desc': 'Steps and time limit per run.',
    'controls.apps.desc': 'Which programs may be automated.',
    'controls.safety.desc': 'Auto stop and visual replay.',
    'controls.group.limits': 'Limits',
    'controls.maxSteps': 'Steps per run',
    'controls.maxMinutes': 'Max time (min)',
    'controls.limitsHint': 'The run stops on its own when it hits a limit.',
    'controls.group.apps': 'Allowed programs',
    'controls.allowlistHint': 'Empty allows every program.',
    'controls.group.safety': 'Safety',
    'controls.safeStop': 'Stop if the window switches by itself',
    'controls.safeStopHint': 'Stops the run if another window steals focus.',
    'controls.visuals': 'Record visual replay',
    'controls.visualsHint': 'Saves a screenshot per step. Stays on this computer.',
    'controls.save': 'Save',
    'controls.saved': 'Saved',
    'card.openPage': 'View step by step',
    'card.opaqueHint': 'The last screen exposed no buttons or fields (canvas or app without accessibility).',
    'replay.title': 'Replay',
    'replay.empty': 'No screenshots in this run. Turn on "Record visual replay" in controls.',
    'replay.play': 'Play',
    'replay.pause': 'Pause',
    'replay.truncated': 'partial replay: not every step fit in the images',
    'common.loading': 'Loading…',
    'common.loadError': 'Could not load. Try again.',
    'common.retry': 'Retry',
    'run.step': 'step',
    'run.pending': 'Pending',
    'run.statusUnknown': 'Unknown status',
    'run.stepsTruncated': 'Showing last {shown} of {total} steps',
    'history.filter.stopped': 'Stopped',
    'replay.previous': 'Previous step',
    'replay.next': 'Next step',
    'replay.frame': 'Step screenshot',
    'image.label': 'Image',
    'image.close': 'Close',
    'image.open': 'View full size',
    'controls.saveError': 'Could not save. Try again.',
  },
  es: {
    'tips.1': 'Consejo: pídelo en lenguaje natural — "abre el Bloc de notas y escribe mi lista".',
    'tips.2': 'Consejo: limita lo que se puede automatizar en Programas permitidos.',
    'tips.3': '¿Sabías que la ejecución se detiene si otra ventana roba el foco? Puedes cambiarlo en Seguridad.',
    'tips.4': 'Cada clic y escritura se convierte en un paso del replay: haz clic en las miniaturas para saltar.',
    'tips.5': '¿Sabías que las capturas del replay se quedan solo en tu computadora?',
    'tips.6': 'Los límites de pasos y tiempo evitan que una automatización se quede atascada.',
    'tips.7': 'Las pantallas opacas, como canvas y juegos, no exponen botones: MomAI avisa cuando no puede hacer clic.',
    'tips.8': 'Cada ejecución queda en el Historial con sus pasos, lista para revisar.',
    'run.history': 'Historial',
    'history.filter.all': 'Todas',
    'history.filter.active': 'Activas',
    'history.filter.done': 'Completadas',
    'history.filter.error': 'Con error',
    'history.filter.empty': 'Ninguna ejecución en este filtro',
    'run.noRuns': 'Aún no hay ejecuciones. Pídele al chat que automatice algo en la computadora.',
    'run.noSteps': 'Ningún paso registrado',
    'run.steps': 'pasos',
    'run.stop': 'Detener',
    'run.stopping': 'Deteniendo...',
    'run.stopped': 'Detenida',
    'run.active': 'En ejecución',
    'run.done': 'Completada',
    'run.error': 'Con error',
    'controls.back': 'Volver',
    'controls.limits.open': 'Abrir Límites...',
    'controls.apps.open': 'Abrir Programas permitidos...',
    'controls.safety.open': 'Abrir Seguridad...',
    'controls.limits.desc': 'Pasos y tiempo máximo por ejecución.',
    'controls.apps.desc': 'Qué programas se pueden automatizar.',
    'controls.safety.desc': 'Parada automática y replay visual.',
    'controls.group.limits': 'Límites',
    'controls.maxSteps': 'Pasos por ejecución',
    'controls.maxMinutes': 'Tiempo máximo (min)',
    'controls.limitsHint': 'La ejecución se detiene sola al alcanzar el límite.',
    'controls.group.apps': 'Programas permitidos',
    'controls.allowlistHint': 'Vacío permite todos los programas.',
    'controls.group.safety': 'Seguridad',
    'controls.safeStop': 'Detener si la ventana cambia sola',
    'controls.safeStopHint': 'Detiene la ejecución si otra ventana roba el foco.',
    'controls.visuals': 'Grabar replay visual',
    'controls.visualsHint': 'Guarda una captura por paso. Solo en esta computadora.',
    'controls.save': 'Guardar',
    'controls.saved': 'Guardado',
    'card.openPage': 'Ver paso a paso',
    'card.opaqueHint': 'La última pantalla no expuso botones ni campos (canvas o app sin accesibilidad).',
    'replay.title': 'Replay',
    'replay.empty': 'Sin capturas en esta ejecución. Activa "Grabar replay visual" en los controles.',
    'replay.play': 'Reproducir',
    'replay.pause': 'Pausar',
    'replay.truncated': 'replay parcial: no todos los pasos caben en las imágenes',
    'common.loading': 'Cargando…',
    'common.loadError': 'No se pudo cargar. Inténtalo de nuevo.',
    'common.retry': 'Reintentar',
    'run.step': 'paso',
    'run.pending': 'Pendiente',
    'run.statusUnknown': 'Estado desconocido',
    'run.stepsTruncated': 'Mostrando los últimos {shown} de {total} pasos',
    'history.filter.stopped': 'Detenidas',
    'replay.previous': 'Paso anterior',
    'replay.next': 'Paso siguiente',
    'replay.frame': 'Captura del paso',
    'image.label': 'Imagen',
    'image.close': 'Cerrar',
    'image.open': 'Ver en tamaño completo',
    'controls.saveError': 'No se pudo guardar. Inténtalo de nuevo.',
  },
  fr: {
    'tips.1': 'Astuce : demandez en langage naturel — « ouvrez le Bloc-notes et écrivez ma liste ».',
    'tips.2': 'Astuce : limitez ce qui peut être automatisé dans Programmes autorisés.',
    'tips.3': "Le saviez-vous ? L'exécution s'arrête si une autre fenêtre prend le focus — modifiable dans Sécurité.",
    'tips.4': 'Chaque clic et chaque saisie devient une étape du replay — cliquez sur les vignettes pour sauter.',
    'tips.5': 'Le saviez-vous ? Les captures du replay restent uniquement sur votre ordinateur.',
    'tips.6': "Les limites d'étapes et de durée évitent qu'une automatisation reste bloquée.",
    'tips.7': "Les écrans opaques, comme canvas et les jeux, n'exposent aucun bouton — MomAI vous prévient quand elle ne peut pas cliquer.",
    'tips.8': "Chaque exécution reste dans l'historique avec ses étapes, prête à consulter.",
    'run.history': 'Historique',
    'history.filter.all': 'Toutes',
    'history.filter.active': 'Actives',
    'history.filter.done': 'Terminées',
    'history.filter.error': 'En erreur',
    'history.filter.empty': 'Aucune exécution dans ce filtre',
    'run.noRuns': "Aucune exécution pour l'instant. Demandez au chat d'automatiser quelque chose sur l'ordinateur.",
    'run.noSteps': 'Aucune étape enregistrée',
    'run.steps': 'étapes',
    'run.stop': 'Arrêter',
    'run.stopping': 'Arrêt...',
    'run.stopped': 'Arrêtée',
    'run.active': 'En cours',
    'run.done': 'Terminée',
    'run.error': 'En erreur',
    'controls.back': 'Retour',
    'controls.limits.open': 'Ouvrir les Limites...',
    'controls.apps.open': 'Ouvrir les Programmes autorisés...',
    'controls.safety.open': 'Ouvrir la Sécurité...',
    'controls.limits.desc': 'Étapes et durée max. par exécution.',
    'controls.apps.desc': 'Quels programmes peuvent être automatisés.',
    'controls.safety.desc': 'Arrêt automatique et replay visuel.',
    'controls.group.limits': 'Limites',
    'controls.maxSteps': 'Étapes par exécution',
    'controls.maxMinutes': 'Durée max. (min)',
    'controls.limitsHint': "L'exécution s'arrête d'elle-même dès qu'une limite est atteinte.",
    'controls.group.apps': 'Programmes autorisés',
    'controls.allowlistHint': 'Vide autorise tous les programmes.',
    'controls.group.safety': 'Sécurité',
    'controls.safeStop': 'Arrêter si la fenêtre change seule',
    'controls.safeStopHint': "Arrête l'exécution si une autre fenêtre prend le focus.",
    'controls.visuals': 'Enregistrer le replay visuel',
    'controls.visualsHint': 'Enregistre une capture par étape. Reste sur cet ordinateur.',
    'controls.save': 'Enregistrer',
    'controls.saved': 'Enregistré',
    'card.openPage': 'Voir étape par étape',
    'card.opaqueHint': "Le dernier écran n'a exposé aucun bouton ni champ (canvas ou app sans accessibilité).",
    'replay.title': 'Replay',
    'replay.empty': "Aucune capture dans cette exécution. Activez « Enregistrer le replay visuel » dans les contrôles.",
    'replay.play': 'Lire',
    'replay.pause': 'Pause',
    'replay.truncated': 'replay partiel : toutes les étapes ne tiennent pas dans les images',
    'common.loading': 'Chargement…',
    'common.loadError': 'Impossible de charger. Réessayez.',
    'common.retry': 'Réessayer',
    'run.step': 'étape',
    'run.pending': 'En attente',
    'run.statusUnknown': 'Statut inconnu',
    'run.stepsTruncated': 'Affichage des {shown} dernières étapes sur {total}',
    'history.filter.stopped': 'Arrêtées',
    'replay.previous': 'Étape précédente',
    'replay.next': 'Étape suivante',
    'replay.frame': "Capture d'écran de l'étape",
    'image.label': 'Image',
    'image.close': 'Fermer',
    'image.open': 'Voir en plein écran',
    'controls.saveError': "Impossible d'enregistrer. Réessayez.",
  },
  de: {
    'tips.1': 'Tipp: in natürlicher Sprache fragen — „Öffne Notepad und schreibe meine Liste".',
    'tips.2': 'Tipp: Schränken Sie unter Erlaubte Programme ein, was automatisiert werden darf.',
    'tips.3': 'Wussten Sie? Die Ausführung stoppt, wenn ein anderes Fenster den Fokus stiehlt — änderbar unter Sicherheit.',
    'tips.4': 'Jeder Klick und jede Eingabe wird ein Schritt im Replay — klicken Sie auf die Miniaturen, um zu springen.',
    'tips.5': 'Wussten Sie? Die Replay-Screenshots bleiben nur auf Ihrem Computer.',
    'tips.6': 'Schritt- und Zeitlimits verhindern, dass eine Automatisierung hängen bleibt.',
    'tips.7': 'Opake Bildschirme wie Canvas und Spiele zeigen keine Schaltflächen — MomAI sagt Bescheid, wenn sie nicht klicken kann.',
    'tips.8': 'Jede Ausführung bleibt mit ihren Schritten im Verlauf, bereit zum Nachsehen.',
    'run.history': 'Verlauf',
    'history.filter.all': 'Alle',
    'history.filter.active': 'Aktiv',
    'history.filter.done': 'Abgeschlossen',
    'history.filter.error': 'Mit Fehler',
    'history.filter.empty': 'Keine Ausführung in diesem Filter',
    'run.noRuns': 'Noch keine Ausführungen. Bitte den Chat, etwas am Computer zu automatisieren.',
    'run.noSteps': 'Keine Schritte aufgezeichnet',
    'run.steps': 'Schritte',
    'run.stop': 'Stoppen',
    'run.stopping': 'Wird gestoppt...',
    'run.stopped': 'Gestoppt',
    'run.active': 'Läuft',
    'run.done': 'Abgeschlossen',
    'run.error': 'Fehler',
    'controls.back': 'Zurück',
    'controls.limits.open': 'Limits Öffnen...',
    'controls.apps.open': 'Erlaubte Programme Öffnen...',
    'controls.safety.open': 'Sicherheit Öffnen...',
    'controls.limits.desc': 'Schritte und Zeitlimit pro Ausführung.',
    'controls.apps.desc': 'Welche Programme automatisiert werden dürfen.',
    'controls.safety.desc': 'Auto-Stopp und visuelles Replay.',
    'controls.group.limits': 'Limits',
    'controls.maxSteps': 'Schritte pro Ausführung',
    'controls.maxMinutes': 'Max. Zeit (min)',
    'controls.limitsHint': 'Die Ausführung stoppt selbst, sobald ein Limit erreicht ist.',
    'controls.group.apps': 'Erlaubte Programme',
    'controls.allowlistHint': 'Leer erlaubt alle Programme.',
    'controls.group.safety': 'Sicherheit',
    'controls.safeStop': 'Stoppen, wenn das Fenster selbst wechselt',
    'controls.safeStopHint': 'Stoppt die Ausführung, wenn ein anderes Fenster den Fokus stiehlt.',
    'controls.visuals': 'Visuelles Replay aufzeichnen',
    'controls.visualsHint': 'Speichert einen Screenshot pro Schritt. Bleibt auf diesem Computer.',
    'controls.save': 'Speichern',
    'controls.saved': 'Gespeichert',
    'card.openPage': 'Schritt für Schritt ansehen',
    'card.opaqueHint': 'Der letzte Bildschirm zeigte keine Schaltflächen oder Felder (Canvas oder App ohne Barrierefreiheit).',
    'replay.title': 'Replay',
    'replay.empty': 'Keine Screenshots in dieser Ausführung. „Visuelles Replay aufzeichnen" in den Steuerelementen aktivieren.',
    'replay.play': 'Abspielen',
    'replay.pause': 'Pausieren',
    'replay.truncated': 'Teil-Replay: nicht alle Schritte passen in die Bilder',
    'common.loading': 'Wird geladen…',
    'common.loadError': 'Laden nicht möglich. Erneut versuchen.',
    'common.retry': 'Erneut versuchen',
    'run.step': 'Schritt',
    'run.pending': 'Ausstehend',
    'run.statusUnknown': 'Unbekannter Status',
    'run.stepsTruncated': 'Letzte {shown} von {total} Schritten werden angezeigt',
    'history.filter.stopped': 'Gestoppt',
    'replay.previous': 'Vorheriger Schritt',
    'replay.next': 'Nächster Schritt',
    'replay.frame': 'Screenshot des Schritts',
    'image.label': 'Bild',
    'image.close': 'Schließen',
    'image.open': 'In voller Größe anzeigen',
    'controls.saveError': 'Speichern nicht möglich. Erneut versuchen.',
  },
  it: {
    'tips.1': 'Suggerimento: chiedi in linguaggio naturale — "apri il Blocco note e scrivi la mia lista".',
    'tips.2': 'Suggerimento: limita cosa può essere automatizzato in Programmi consentiti.',
    'tips.3': "Lo sapevi? L'esecuzione si ferma se un'altra finestra ruba il focus — puoi cambiarlo in Sicurezza.",
    'tips.4': 'Ogni clic e digitazione diventa un passaggio nel replay — clicca le miniature per saltare.',
    'tips.5': 'Lo sapevi? Gli screenshot del replay restano solo sul tuo computer.',
    'tips.6': "I limiti di passaggi e tempo evitano che un'automazione resti bloccata.",
    'tips.7': 'Le schermate opache, come canvas e giochi, non espongono pulsanti — MomAI avvisa quando non può cliccare.',
    'tips.8': 'Ogni esecuzione resta in Cronologia con i suoi passaggi, pronta da rivedere.',
    'run.history': 'Cronologia',
    'history.filter.all': 'Tutte',
    'history.filter.active': 'Attive',
    'history.filter.done': 'Completate',
    'history.filter.error': 'Con errore',
    'history.filter.empty': 'Nessuna esecuzione in questo filtro',
    'run.noRuns': 'Nessuna esecuzione ancora. Chiedi in chat di automatizzare qualcosa sul computer.',
    'run.noSteps': 'Nessun passaggio registrato',
    'run.steps': 'passaggi',
    'run.stop': 'Ferma',
    'run.stopping': 'Arresto...',
    'run.stopped': 'Fermata',
    'run.active': 'In esecuzione',
    'run.done': 'Completata',
    'run.error': 'Con errore',
    'controls.back': 'Indietro',
    'controls.limits.open': 'Apri Limiti...',
    'controls.apps.open': 'Apri Programmi consentiti...',
    'controls.safety.open': 'Apri Sicurezza...',
    'controls.limits.desc': 'Passaggi e tempo massimo per esecuzione.',
    'controls.apps.desc': 'Quali programmi possono essere automatizzati.',
    'controls.safety.desc': 'Arresto automatico e replay visivo.',
    'controls.group.limits': 'Limiti',
    'controls.maxSteps': 'Passaggi per esecuzione',
    'controls.maxMinutes': 'Tempo massimo (min)',
    'controls.limitsHint': "L'esecuzione si ferma da sola al raggiungere il limite.",
    'controls.group.apps': 'Programmi consentiti',
    'controls.allowlistHint': 'Vuoto consente tutti i programmi.',
    'controls.group.safety': 'Sicurezza',
    'controls.safeStop': 'Ferma se la finestra cambia da sola',
    'controls.safeStopHint': "Ferma l'esecuzione se un'altra finestra ruba il focus.",
    'controls.visuals': 'Registra replay visivo',
    'controls.visualsHint': 'Salva uno screenshot per passaggio. Resta su questo computer.',
    'controls.save': 'Salva',
    'controls.saved': 'Salvato',
    'card.openPage': 'Vedi passo passo',
    'card.opaqueHint': "L'ultima schermata non ha esposto pulsanti né campi (canvas o app senza accessibilità).",
    'replay.title': 'Replay',
    'replay.empty': 'Nessuno screenshot in questa esecuzione. Attiva "Registra replay visivo" nei controlli.',
    'replay.play': 'Riproduci',
    'replay.pause': 'Pausa',
    'replay.truncated': 'replay parziale: non tutti i passaggi rientrano nelle immagini',
    'common.loading': 'Caricamento…',
    'common.loadError': 'Impossibile caricare. Riprova.',
    'common.retry': 'Riprova',
    'run.step': 'passaggio',
    'run.pending': 'In sospeso',
    'run.statusUnknown': 'Stato sconosciuto',
    'run.stepsTruncated': 'Vengono mostrati gli ultimi {shown} di {total} passaggi',
    'history.filter.stopped': 'Fermate',
    'replay.previous': 'Passaggio precedente',
    'replay.next': 'Passaggio successivo',
    'replay.frame': 'Screenshot del passaggio',
    'image.label': 'Immagine',
    'image.close': 'Chiudi',
    'image.open': 'Visualizza a schermo intero',
    'controls.saveError': 'Impossibile salvare. Riprova.',
  },
}

export type LocaleId = keyof typeof STRINGS
export type StringKey = keyof (typeof STRINGS)['en-US']
export const SUPPORTED_LOCALES = Object.keys(STRINGS) as LocaleId[]

/* Compile-time completeness: every locale must carry every en-US key.
   (Excess keys are allowed by this check, missing keys are not; the parity
   test guards the exact key sets.) */
type _CompletenessCheck = { [L in LocaleId]: Record<StringKey, string> }
const _stringsCompleteness: _CompletenessCheck = STRINGS
void _stringsCompleteness

/* Locale ids that map 1:1; pt/en collapse to their regional variants and
   unknown languages fall back to English instead of Portuguese. */
const LOCALE_MAP: Record<string, string> = {
  pt: 'pt-BR',
  en: 'en-US',
  es: 'es',
  fr: 'fr',
  de: 'de',
  it: 'it',
}

function resolveLocale(raw: unknown): string {
  const value = String(raw || '').trim().toLowerCase()
  if (!value) return DEFAULT_LOCALE
  return LOCALE_MAP[value.slice(0, 2)] || DEFAULT_LOCALE
}

function detectLocale(): string {
  try {
    const sdkLocale = getSDK()?.i18n?.getLocale?.()
    if (sdkLocale) return resolveLocale(sdkLocale)
  } catch {
    /* ignore */
  }
  try {
    const nav = typeof navigator !== 'undefined' ? navigator.language : ''
    if (nav) return resolveLocale(nav)
  } catch {
    /* ignore */
  }
  return DEFAULT_LOCALE
}

export type TranslateParams = Record<string, string | number>
export type TranslateFn = (key: string, params?: TranslateParams) => string

/** Replaces `{name}` placeholders with the given params (missing ones stay). */
export function interpolate(template: string, params?: TranslateParams): string {
  if (!params) return template
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    params[name] !== undefined ? String(params[name]) : match
  )
}

/**
 * Pure translation lookup with fallback locale -> en-US -> pt-BR -> key.
 * Returning the raw key is the last resort for unknown keys only; the
 * completeness check above ensures every shipped key resolves.
 */
export function translate(locale: string, key: string, params?: TranslateParams): string {
  const table = STRINGS as Record<string, Record<string, string>>
  const template =
    table[locale]?.[key] || table[DEFAULT_LOCALE]?.[key] || table['pt-BR']?.[key] || key
  return interpolate(template, params)
}

/** Localized step count with singular/plural handling ("1 step" / "2 steps"). */
export function stepsLabel(count: number, t: TranslateFn): string {
  return count === 1 ? `${count} ${t('run.step')}` : `${count} ${t('run.steps')}`
}

export function useI18n() {
  const [locale, setLocale] = useState(detectLocale)
  useEffect(() => {
    try {
      return getSDK()?.i18n?.onLocaleChange?.((next: string) => {
        setLocale(resolveLocale(next))
      })
    } catch {
      return undefined
    }
  }, [])
  const t = useCallback<TranslateFn>(
    (key, params) => translate(locale, key, params),
    [locale]
  )
  return { t, locale }
}
