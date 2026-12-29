// Pour comparer ou chercher sans tenir compte des accents ni des majuscules
export const sansAccent = s => (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
