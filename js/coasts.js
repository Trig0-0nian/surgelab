/*
 * SurgeLab - coasts.js
 * The coasts in the lab: what the interface needs to know about each one, and the open-sea tide used there.
 * tideAmp is the M2 amplitude (m) at the open sea that gives the observed tide at the reference place.
 * Headings are directions of travel (degrees, 0 = north) labelled by where the storm comes from.
 */
(function (root) {
  'use strict';
  const COASTS = {
    bengal: {
      name: 'Bay of Bengal', where: 'Bangladesh, India and Myanmar', basin: 'North Indian Ocean', hemi: 'north',
      lonlat: [89.5, 20.5], box: [85.6, 93.4, 17.5, 23.6],
      tideAmp: 1, tideRef: 'Hiron Point', tideNote: 'The delta coast has tides of 3 to 6 m.',
      storms: ['bhola1970', 'chattogram1991', 'sidr2007', 'amphan2020'], storm: 'chattogram1991',
      forest: 'Sundarbans', embank: true,
      headings: [['0', 'South'], ['22', 'South-southwest'], ['45', 'Southwest'], ['-22', 'South-southeast']],
      custom: { place: 'Kuakata', heading: 45, speed: 18, wind: 200, size: 35 },
      names: ['Chattogram', "Cox's Bazar", 'Sandwip', 'Bhola', 'Kuakata', 'Barguna', 'Hiron Point', 'Sagar Island', 'Paradip', 'Sittwe'],
      few: ['Chattogram', 'Bhola', 'Kuakata', 'Sagar Island'],
      water: [['Bay of Bengal', 88.6, 19.0]],
      why: 'A wide, shallow shelf, the funnel of the Meghna estuary and land barely above the tide. The bay sees about 5% of the world\'s tropical cyclones and most of the deadliest surges on record.',
      worst: 'Bhola, 1970: 300,000 to 500,000 deaths',
      service: 'the Bangladesh Meteorological Department or the India Meteorological Department'
    },
    gulf: {
      name: 'Gulf of Mexico', where: 'Texas, Louisiana, Mississippi and Alabama, United States', basin: 'North Atlantic', hemi: 'north',
      lonlat: [-91.8, 28.7], box: [-96.4, -87.2, 26.4, 31.0],
      tideAmp: 0.25, tideRef: 'Galveston', tideNote: 'Gulf tides are small, about half a metre.',
      storms: ['katrina2005', 'camille1969', 'ike2008'], storm: 'katrina2005',
      forest: null, embank: false,
      headings: [['0', 'South'], ['-22', 'South-southeast'], ['-45', 'Southeast'], ['22', 'South-southwest']],
      custom: { place: 'Grand Isle', heading: 0, speed: 18, wind: 220, size: 40 },
      names: ['Freeport', 'Galveston', 'Bolivar Peninsula', 'Cameron', 'Grand Isle', 'Buras', 'Waveland', 'Gulfport', 'Biloxi', 'Dauphin Island'],
      few: ['Galveston', 'Grand Isle', 'Gulfport'],
      water: [['Gulf of Mexico', -91.6, 27.3]],
      why: 'A broad, shallow shelf off Louisiana and Mississippi, and coastal land only a few metres high. Katrina left the highest surge ever measured in the United States.',
      worst: 'Katrina, 2005: about 1,400 deaths',
      service: 'the US National Hurricane Center'
    },
    sofala: {
      name: 'Sofala coast', where: 'Beira and central Mozambique', basin: 'South-West Indian Ocean', hemi: 'south',
      lonlat: [36.4, -19.6], box: [33.9, 39.0, -22.6, -16.6],
      tideAmp: 1.0, tideRef: 'Beira', tideNote: 'Beira has some of the largest tides in the Indian Ocean, up to 6.5 m.',
      storms: ['idai2019'], storm: 'idai2019',
      forest: null, embank: false,
      headings: [['270', 'East'], ['248', 'East-northeast'], ['292', 'East-southeast'], ['225', 'Northeast']],
      custom: { place: 'Beira', heading: 270, speed: 12, wind: 180, size: 30 },
      names: ['Beira', 'Nova Sofala', 'Machanga', 'Vilankulo', 'Chinde', 'Quelimane', 'Pebane'],
      few: ['Beira', 'Quelimane', 'Vilankulo'],
      water: [['Mozambique Channel', 37.4, -20.8]],
      why: 'The Sofala Bank is one of the widest shelves in Africa, and huge tides decide how high the water can go. South of the equator the worst surge falls to the left of the track.',
      worst: 'Idai, 2019: over 1,000 deaths',
      service: 'Mozambique\'s National Institute of Meteorology (INAM)'
    },
    leyte: {
      name: 'Leyte Gulf', where: 'Tacloban, Leyte and Samar, Philippines', basin: 'Western Pacific', hemi: 'north',
      lonlat: [125.25, 11.1], box: [124.35, 126.15, 10.15, 12.05],
      tideAmp: 0.33, tideRef: 'Tacloban', tideNote: 'Tides in Leyte Gulf are about 1 m.',
      storms: ['haiyan2013'], storm: 'haiyan2013',
      forest: null, embank: false,
      headings: [['270', 'East'], ['292', 'East-southeast'], ['248', 'East-northeast'], ['315', 'Southeast']],
      custom: { place: 'Tolosa', heading: 270, speed: 30, wind: 230, size: 20 },
      names: ['Tacloban', 'Basey', 'Palo', 'Tolosa', 'Dulag', 'Abuyog', 'Marabut', 'Guiuan', 'Ormoc'],
      few: ['Tacloban', 'Guiuan', 'Ormoc'],
      water: [['Leyte Gulf', 125.42, 10.62], ['San Pedro Bay', 125.12, 11.17]],
      why: 'Tacloban sits at the narrow end of San Pedro Bay, a shallow funnel less than 10 m deep that traps the water a typhoon drives in from the Pacific.',
      worst: 'Haiyan, 2013: over 6,300 deaths',
      service: 'PAGASA, the Philippine weather service'
    }
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = COASTS;
  else root.SL_COASTS = COASTS;
})(typeof self !== 'undefined' ? self : this);
