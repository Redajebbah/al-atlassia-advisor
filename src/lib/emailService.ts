import { InsuranceType, ClientInfo, Language } from '@/types/chatbot';
import { t, getHourOptions } from '@/lib/translations';

// Les demandes sont envoyées à l'agence par la fonction serveur /api/notify (fournisseur : Resend).
// Le navigateur n'envoie que des données : destinataire, clé API et mise en forme restent côté serveur.

interface EmailData {
  selectedInsurance: InsuranceType;
  insuranceData: Record<string, any>;
  clientInfo: ClientInfo;
  language: Language;
  /** Identique pour un même envoi : un « Réessayer » ne crée pas de doublon */
  requestId?: string;
}

// Translate insurance types
const translateInsuranceType = (type: InsuranceType, lang: Language): string => {
  const translations: Record<InsuranceType, { fr: string; ar: string }> = {
    automobile: { fr: 'Assurance Automobile', ar: 'تأمين السيارات' },
    habitation: { fr: 'Assurance Habitation', ar: 'تأمين السكن' },
    sante: { fr: 'Assurance Santé', ar: 'التأمين الصحي' },
    vie: { fr: 'Assurance Vie', ar: 'التأمين على الحياة' },
    entreprises: { fr: 'Assurance Entreprises', ar: 'تأمين الشركات' },
    professionnels: { fr: 'Assurance Professionnels', ar: 'التأمين المهني' },
    scolaire: { fr: 'Assurance Scolaire', ar: 'التأمين المدرسي' },
    autres: { fr: 'Autres Assurances', ar: 'تأمينات أخرى' },
    transport_public: { fr: 'Assurance Transport Public des Voyageurs', ar: 'تأمين النقل العمومي للمسافرين' },
    renouvellement: { fr: 'Renouvellement de contrat d\'assurance', ar: 'تجديد عقد تأمين' },
  };
  return translations[type][lang];
};

// Format insurance details based on type
const formatInsuranceDetails = (
  type: InsuranceType,
  data: Record<string, any>,
  lang: Language
): string => {
  const details: string[] = [];

  switch (type) {
    case 'automobile':
      if (data.vehicleType) {
        const vehicleLabel = t(data.vehicleType as any, lang) || data.vehicleType;
        details.push(`${lang === 'fr' ? 'Type de véhicule' : 'نوع المركبة'}: ${vehicleLabel}`);
      }
      if (data.registrationNumber) {
        details.push(`${t('registrationLabel', lang)}: ${data.registrationNumber}`);
      }
      break;

    case 'habitation':
      if (data.housingType) {
        details.push(`${lang === 'fr' ? 'Type de logement' : 'نوع السكن'}: ${data.housingType}`);
      }
      if (data.housingStatus || data.status) {
        const status = data.housingStatus || data.status;
        details.push(`${lang === 'fr' ? 'Statut' : 'الحالة'}: ${t(status as any, lang) || status}`);
      }
      if (data.value) {
        details.push(`${lang === 'fr' ? 'Valeur' : 'القيمة'}: ${data.value} MAD`);
      }
      if (data.furnitureValue) {
        details.push(`${lang === 'fr' ? 'Valeur du mobilier' : 'قيمة الأثاث'}: ${data.furnitureValue} MAD`);
      }
      break;

    case 'sante':
      if (data.coverage) {
        details.push(`${lang === 'fr' ? 'Couverture' : 'التغطية'}: ${data.coverage}`);
      }
      // For individual coverage
      if (data.coverage === 'individuel' && data.age) {
        details.push(`${lang === 'fr' ? 'Âge' : 'العمر'}: ${data.age}`);
      }
      // For family coverage with new spouse/children structure
      if (data.coverage === 'famille') {
        // Check if we have the new structure (spousesCount/childrenCount)
        if (data.spousesCount !== undefined) {
          details.push(`${lang === 'fr' ? 'Nombre d\'épouses' : 'عدد الزوجات'}: ${data.spousesCount}`);
          
          if (data.spousesAges && data.spousesAges.length > 0) {
            const agesLabel = lang === 'fr' ? 'Âges des épouses' : 'أعمار الزوجات';
            details.push(`${agesLabel}: ${data.spousesAges.join(', ')}`);
          }
        }
        
        if (data.childrenCount !== undefined) {
          details.push(`${lang === 'fr' ? 'Nombre d\'enfants' : 'عدد الأبناء'}: ${data.childrenCount}`);
          
          if (data.childrenAges && data.childrenAges.length > 0) {
            const agesLabel = lang === 'fr' ? 'Âges des enfants' : 'أعمار الأبناء';
            details.push(`${agesLabel}: ${data.childrenAges.join(', ')}`);
          }
        }
        
        // Fallback to old structure for backward compatibility
        if (data.familyMembersCount && data.spousesCount === undefined) {
          details.push(`${lang === 'fr' ? 'Nombre de membres' : 'عدد الأفراد'}: ${data.familyMembersCount}`);
        }
        if (data.familyMembersAges && data.familyMembersAges.length > 0 && data.spousesCount === undefined) {
          const agesLabel = lang === 'fr' 
            ? 'Âges des membres de la famille' 
            : 'أعمار أفراد العائلة';
          details.push(`${agesLabel}: ${data.familyMembersAges.join(', ')}`);
        }
      }
      if (data.hasCurrentInsurance !== undefined) {
        details.push(
          `${lang === 'fr' ? 'Assurance actuelle' : 'التأمين الحالي'}: ${data.hasCurrentInsurance ? (lang === 'fr' ? 'Oui' : 'نعم') : (lang === 'fr' ? 'Non' : 'لا')
          }`
        );
      }
      if (data.currentInsuranceType) {
        details.push(`${lang === 'fr' ? 'Type d\'assurance actuelle' : 'نوع التأمين الحالي'}: ${data.currentInsuranceType}`);
      }
      break;

    case 'vie':
      if (data.contactMethod) {
        details.push(`${lang === 'fr' ? 'Méthode de contact' : 'طريقة الاتصال'}: ${data.contactMethod}`);
      }
      break;

    case 'entreprises':
      if (data.activityType) {
        details.push(`${lang === 'fr' ? 'Type d\'activité' : 'نوع النشاط'}: ${data.activityType}`);
      }
      if (data.insuranceTypes && data.insuranceTypes.length > 0) {
        const mapped = data.insuranceTypes.map((id: string) => t(id as any, lang) || id);
        details.push(
          `${lang === 'fr' ? 'Types d\'assurance' : 'أنواع التأمين'}: ${mapped.join(', ')}`
        );
      }
      break;

    case 'professionnels':
      if (data.professionType) {
        details.push(`${lang === 'fr' ? 'Profession' : 'المهنة'}: ${data.professionType}`);
      }
      if (data.insuranceTypes && data.insuranceTypes.length > 0) {
        details.push(
          `${lang === 'fr' ? 'Types d\'assurance' : 'أنواع التأمين'}: ${data.insuranceTypes.join(', ')}`
        );
      }
      break;

    case 'scolaire':
      if (data.coverageTypes && data.coverageTypes.length > 0) {
        const mapped = data.coverageTypes.map((id: string) => t(id as any, lang) || id);
        details.push(
          `${lang === 'fr' ? 'Types de couverture' : 'أنواع التغطية'}: ${mapped.join(', ')}`
        );
      }
      if (data.institutionName) {
        details.push(`${lang === 'fr' ? 'Nom de l\'établissement' : 'اسم المؤسسة'}: ${data.institutionName}`);
      }
      break;

    case 'transport_public':
      if (data.transportMeans) {
        const transportLabel = t(data.transportMeans as any, lang) || data.transportMeans;
        details.push(`${lang === 'fr' ? 'Moyen de transport' : 'وسيلة النقل'}: ${transportLabel}`);
      }
      break;

    case 'autres':
      if (data.autresNeed) {
        details.push(`${lang === 'fr' ? 'Besoin exprimé' : 'الحاجة المعبر عنها'}: ${data.autresNeed}`);
      }
      break;

    case 'renouvellement':
      // Renouvellement has no specific insurance data, just client info
      break;
  }

  return details.length > 0 ? details.join('\n') : (lang === 'fr' ? 'N/A' : 'غير متاح');
};

// Format contact preference in French
const formatContactPreference = (preference: string, lang: Language): string => {
  const prefs: Record<string, { fr: string; ar: string }> = {
    whatsapp: { fr: 'WhatsApp', ar: 'واتساب' },
    appel: { fr: 'Appel téléphonique', ar: 'مكالمة هاتفية' },
  };
  return prefs[preference]?.[lang] || preference;
};

export const newRequestId = () =>
  (typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
  ).replace(/[^A-Za-z0-9_-]/g, '');

/** Prépare la demande telle que l'agence la lira (libellés en français). */
export const buildNotifyPayload = (emailData: EmailData) => {
  const { selectedInsurance, insuranceData, clientInfo, language } = emailData;

  // « Libellé: valeur » -> { label, value }
  const details = formatInsuranceDetails(selectedInsurance, insuranceData, 'fr')
    .split('\n')
    .map(line => {
      const i = line.indexOf(': ');
      return i > 0 ? { label: line.slice(0, i), value: line.slice(i + 2) } : null;
    })
    .filter((d): d is { label: string; value: string } => !!d && d.value !== 'N/A');

  const hour = clientInfo.preferredHour
    ? getHourOptions('fr').find(h => h.id === clientInfo.preferredHour)?.label || clientInfo.preferredHour
    : '';

  return {
    requestId: emailData.requestId || newRequestId(),
    language,
    insuranceType: selectedInsurance,
    details,
    client: {
      fullName: clientInfo.fullName || '',
      phone: clientInfo.phone || '',
      city: clientInfo.city || '',
      contactPreference: clientInfo.contactPreference ? formatContactPreference(clientInfo.contactPreference, 'fr') : '',
      preferredDay: clientInfo.preferredDay ? t(clientInfo.preferredDay as any, 'fr') || clientInfo.preferredDay : '',
      preferredHour: hour,
    },
    website: '', // champ anti-robot, toujours vide pour un vrai visiteur
  };
};

export const sendEmailNotification = async (emailData: EmailData): Promise<boolean> => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  try {
    const resp = await fetch('/api/notify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildNotifyPayload(emailData)),
      signal: controller.signal,
    });
    const result = await resp.json().catch(() => null);
    if (!resp.ok || !result?.ok) {
      console.error('Notification refusée', resp.status, result?.error);
      return false;
    }
    return true;
  } catch (error) {
    console.error('Notification impossible', (error as Error)?.name);
    return false;
  } finally {
    clearTimeout(timeout);
  }
};
