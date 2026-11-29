/**
 * Comprehensive Educational Data and Quiz Bank for AI Animal Companion
 * Targets the 6 core species:
 * 1. Rusa Tutul (Axis axis)
 * 2. Rusa Biasa / Jawa (Rusa timorensis / Rusa unicolor)
 * 3. Iguana Hijau (Iguana iguana)
 * 4. Burung Merak (Pavo muticus / Pavo cristatus)
 * 5. Burung Dara / Merpati (Columba livia)
 * 6. Angsa Putih (Cygnus olor)
 */

export const ANIMALS = {
  rusa_tutul: {
    key: 'rusa_tutul',
    name: 'Rusa Tutul',
    englishName: 'Chital / Axis Deer / Spotted Deer',
    latin: 'Axis axis',
    classification: 'Mamalia (Ordo Artiodactyla, Famili Cervidae)',
    dietType: 'Herbivora',
    habitat: 'Padang rumput terbuka, savana, hutan sekunder, dan penangkaran resmi (seperti di Istana Bogor).',
    diet: 'Rumput segar, dedaunan semak belukar, tunas muda pepohonan, serta kulit batang kayu lunak.',
    physicalTraits: 'Tubuh berwarna coklat kemerahan dengan bintik-bintik putih permanen seumur hidup. Jantan memiliki ranggah (tanduk) bercabang tiga yang megah dan diperbarui secara berkala.',
    reproduction: 'Vivipar (melahirkan anak). Masa kebuntingan berlangsung sekitar 7 hingga 8 bulan dan umumnya melahirkan 1 ekor anak.',
    funFact: 'Bintik putih pada tubuh Rusa Tutul tidak pernah pudar meskipun sudah dewasa, berfungsi sebagai kamuflase alami di bawah bayangan dedaunan. Mereka juga bersahabat dengan monyet langur yang bertugas memberi peringatan dini dari puncak pohon.',
    modelType: 'deer_spotted',
    badge: '🦌 Penjaga Savana',
    color: '#d97706',
    lightColor: '#fef3c7',
    icon: '🦌',
    sampleKeywords: ['rusa', 'deer', 'spotted', 'tutul', 'chital', 'axis']
  },

  rusa_biasa: {
    key: 'rusa_biasa',
    name: 'Rusa Biasa / Rusa Jawa',
    englishName: 'Javan Deer / Sambar Deer',
    latin: 'Rusa timorensis / Rusa unicolor',
    classification: 'Mamalia (Ordo Artiodactyla, Famili Cervidae)',
    dietType: 'Herbivora',
    habitat: 'Hutan monsun tropis, padang rumput savana, dan semak belukar terbuka di kepulauan Indonesia.',
    diet: 'Rumput liar, tanaman perdu, pucuk daun semak belukar, ranting muda, serta lumut.',
    physicalTraits: 'Bulu coklat keabu-abuan polos tanpa corak bintik. Postur tubuh lebih kekar dan tegap. Pejantan dewasa memiliki tanduk kokoh bertakuk tajam yang dapat tumbuh besar.',
    reproduction: 'Vivipar (melahirkan anak). Masa gestasi berlangsung selama 8 sampai 9 bulan, biasanya melahirkan 1 ekor anak rusa (fawn).',
    funFact: 'Rusa Jawa adalah perenang yang sangat handal! Mereka mampu menyeberangi muara sungai yang lebar hingga selat antarpulau untuk mencari padang makan baru atau melarikan diri dari pemangsa.',
    modelType: 'deer_plain',
    badge: '🌿 Pengelana Rimba',
    color: '#854d0e',
    lightColor: '#fef9c3',
    icon: '🦌',
    sampleKeywords: ['rusa', 'sambar', 'timorensis', 'javan', 'cervus']
  },

  iguana: {
    key: 'iguana',
    name: 'Iguana Hijau',
    englishName: 'Green Iguana',
    latin: 'Iguana iguana',
    classification: 'Reptilia (Ordo Squamata, Famili Iguanidae)',
    dietType: 'Herbivora (Folivora)',
    habitat: 'Kanopi hutan hujan tropis lembap di dekat aliran sungai, tepi danau, atau perairan tenang.',
    diet: 'Daun-daunan hijau segar, kelopak bunga kembang sepatu, tunas tanaman, dan buah-buahan berdaging lunak.',
    physicalTraits: 'Tubuh bersisik warna hijau cerah hingga zaitun, dilengkapi jajaran duri tajam di sepanjang tulang punggung. Memiliki gelambir kulit besar (dewlap) di bawah leher dan cakar tajam melengkung.',
    reproduction: 'Ovipar (bertelur). Sang betina menggali liang sarang di dalam tanah hangat dan bertelur antara 20 hingga 70 butir telur.',
    funFact: 'Iguana memiliki "mata ketiga" (parietal eye) berupa sisik sensorik transparan di puncak kepalanya untuk mendeteksi perubahan intensitas cahaya bayangan pemangsa dari angkasa. Bila terancam, iguana dapat melompat dari ketinggian 12 meter ke dalam air tanpa terluka sedikit pun!',
    modelType: 'iguana_reptile',
    badge: '🦎 Penjaga Kanopi',
    color: '#16a34a',
    lightColor: '#dcfce7',
    icon: '🦎',
    sampleKeywords: ['iguana', 'lizard', 'reptil', 'green iguana', 'bunglon']
  },

  merak: {
    key: 'merak',
    name: 'Burung Merak',
    englishName: 'Peafowl / Green Peacock',
    latin: 'Pavo muticus / Pavo cristatus',
    classification: 'Aves (Ordo Galliformes, Famili Phasianidae)',
    dietType: 'Omnivora',
    habitat: 'Hutan gugur daun terbuka, tepi hutan jati, padang savana, dan semak belukar yang berdekatan dengan sumber mata air.',
    diet: 'Biji-bijian, tunas daun muda, bunga, serangga, cacing tanah, jangkrik, hingga reptil kecil seperti kadal.',
    physicalTraits: 'Pejantan memiliki mahkota jambul tegak di atas kepala, tubuh berbulu hijau-zamrud atau biru berkilau, dan ekor penutup atas (train) yang sangat panjang dan dapat dimekarkan seperti kipas raksasa dengan corak mata (ocelli).',
    reproduction: 'Ovipar (bertelur). Merak betina bertelur 3 sampai 6 butir di sarang tanah tersembunyi dan mengeraminya selama sekitar 28 hari.',
    funFact: 'Bulu ekor merak yang indah sebenarnya bukan berasal dari zat pigmen warna, melainkan "warna struktural" mikroskopis kristal nanofotonik yang membiaskan cahaya matahari seperti prisma!',
    modelType: 'peacock_bird',
    badge: '🦚 Mahkota Kemilau',
    color: '#0891b2',
    lightColor: '#cffafe',
    icon: '🦚',
    sampleKeywords: ['merak', 'peacock', 'peafowl', 'pavo', 'burung merak']
  },

  burung_dara: {
    key: 'burung_dara',
    name: 'Burung Dara / Merpati',
    englishName: 'Rock Dove / Pigeon',
    latin: 'Columba livia',
    classification: 'Aves (Ordo Columbiformes, Famili Columbidae)',
    dietType: 'Herbivora (Granivora)',
    habitat: 'Tebing bebatuan curam, perkotaan, alun-alun kota, pedesaan, dan atap gedung tinggi di seluruh penjuru dunia.',
    diet: 'Aneka biji-bijian, bulir jagung pecah, gandum, gabah padi, kacang polong, dan remah sereal.',
    physicalTraits: 'Bentuk tubuh aerodinamis gempal, bulu dominan abu-abu kebiruan dengan kemilau leher ungu-kehijauan, dua pita hitam di sayap, dan tonjolan berdaging putih (cere) di atas paruh.',
    reproduction: 'Ovipar (bertelur). Induk betina bertelur 2 butir dan dierami secara bergantian oleh jantan dan betina selama 17 hingga 19 hari.',
    funFact: 'Burung dara memiliki navigasi legendaris (homing ability) yang memanfaatkan medan magnet bumi dan posisi matahari untuk pulang kembali dari jarak ribuan kilometer. Mereka juga menghasilkan "susu tembolok" (crop milk) bernutrisi tinggi untuk anak-anaknya!',
    modelType: 'pigeon_bird',
    badge: '🕊️ Sang Penjelajah Angkasa',
    color: '#64748b',
    lightColor: '#f1f5f9',
    icon: '🕊️',
    sampleKeywords: ['burung dara', 'merpati', 'pigeon', 'dove', 'columba']
  },

  angsa: {
    key: 'angsa',
    name: 'Angsa Putih',
    englishName: 'Mute Swan / White Swan',
    latin: 'Cygnus olor',
    classification: 'Aves (Ordo Anseriformes, Famili Anatidae)',
    dietType: 'Herbivora / Omnivora',
    habitat: 'Danau air tawar berarus tenang, kolam besar, rawa lahan basah, laguna, dan muara sungai bervegetasi subur.',
    diet: 'Tanaman air, akar teratai, gulma air, lumut, ganggang, serangga air, serta siput kecil.',
    physicalTraits: 'Leher panjang lentur yang membentuk lekukan anggun huruf "S", bulu tubuh putih bersih mengkilap, paruh berwarna jingga dengan tonjolan hitam (knob) di pangkal dahi.',
    reproduction: 'Ovipar (bertelur). Bertelur sebanyak 4 hingga 7 butir di sarang terapung besar yang dibangun dari tumpukan alang-alang dan ranting air.',
    funFact: 'Angsa merupakan lambang kesetiaan universal karena umumnya bermonogami seumur hidup (mate for life). Ketika sepasang angsa saling menatap di atas permukaan danau, lengkungan leher mereka membentuk siluet lambang cinta (hati).',
    modelType: 'swan_bird',
    badge: '🦢 Simbol Keanggunan',
    color: '#3b82f6',
    lightColor: '#eff6ff',
    icon: '🦢',
    sampleKeywords: ['angsa', 'swan', 'cygnus', 'angsa putih', 'mute swan']
  },

  ayam: {
    key: 'ayam',
    name: 'Ayam',
    englishName: 'Domestic Chicken',
    latin: 'Gallus gallus domesticus',
    classification: 'Aves (Ordo Galliformes, Famili Phasianidae)',
    dietType: 'Omnivora',
    habitat: 'Peternakan, pekarangan pedesaan, hutan semak (nenek moyang ayam hutan merah Asia Tenggara).',
    diet: 'Biji-bijian, jagung, dedak, cacing tanah, serangga kecil, dan sayuran hijau.',
    physicalTraits: 'Memiliki jengger merah berdaging di atas kepala, pial di bawah paruh, paruh pendek runcing, serta cakar kuat untuk mengais tanah.',
    reproduction: 'Ovipar (bertelur). Induk betina bertelur sekitar 8 hingga 12 butir per periode dan mengeraminya selama 21 hari.',
    funFact: 'Ayam adalah kerabat dekat burung merak dalam famili Phasianidae dan mampu mengenali lebih dari 100 wajah sesama ayam maupun manusia!',
    modelType: 'chicken_bird',
    badge: '🐔 Pengais Fajar',
    color: '#dc2626',
    lightColor: '#fee2e2',
    icon: '🐔',
    sampleKeywords: ['ayam', 'chicken', 'rooster', 'hen', 'gallus']
  },

  bebek: {
    key: 'bebek',
    name: 'Bebek',
    englishName: 'Domestic Duck',
    latin: 'Anas platyrhynchos domesticus',
    classification: 'Aves (Ordo Anseriformes, Famili Anatidae)',
    dietType: 'Omnivora',
    habitat: 'Perairan tawar tenang, kolam, sawah berair, rawa, dan tepi sungai.',
    diet: 'Tanaman air, keong kecil, serangga air, cacing, ikan kecil, serta biji-bijian.',
    physicalTraits: 'Paruh pipih lebar dengan tepi bergerigi halus untuk menyaring makanan di air, kaki berselaput untuk berenang, dan bulu berlapis minyak anti-air.',
    reproduction: 'Ovipar (bertelur). Bebek bertelur 8 hingga 15 butir di sarang kering dekat air dan menetas setelah sekitar 28 hari.',
    funFact: 'Bulu bebek dilapisi minyak khusus dari kelenjar uropigial sehingga tetap kering meski berjam-jam berenang di air!',
    modelType: 'duck_bird',
    badge: '🦆 Perenang Lincah',
    color: '#0d9488',
    lightColor: '#ccfbf1',
    icon: '🦆',
    sampleKeywords: ['bebek', 'duck', 'itik', 'anas']
  }
};

/**
 * Verified Curated Quiz Bank (5 Questions per species, total 30 questions)
 */
export const QUIZ_BANK = {
  rusa_tutul: [
    {
      id: 'rt_q1',
      question: 'Apakah nama ilmiah (nama Latin) dari Rusa Tutul?',
      options: ['Axis axis', 'Rusa timorensis', 'Cervus elaphus', 'Pavo muticus'],
      correctIndex: 0,
      category: 'Nama Ilmiah',
      explanation: 'Nama ilmiah resmi Rusa Tutul adalah Axis axis yang merupakan famili Cervidae.'
    },
    {
      id: 'rt_q2',
      question: 'Bagaimanakah sifat bintik-bintik putih pada bulu Rusa Tutul saat hewan tersebut bertambah dewasa?',
      options: ['Akan hilang berubah menjadi coklat polos', 'Tetap bertahan permanen sepanjang masa hidupnya', 'Berubah menjadi garis belang hitam', 'Hanya tampak saat musim dingin'],
      correctIndex: 1,
      category: 'Ciri Fisik',
      explanation: 'Bintik putih Rusa Tutul bersifat permanen seumur hidup, berguna untuk kamuflase bayangan matahari.'
    },
    {
      id: 'rt_q3',
      question: 'Bagaimanakah cara berkembang biak Rusa Tutul?',
      options: ['Ovipar (Bertelur)', 'Vivipar (Melahirkan)', 'Ovovivipar (Bertelur-melahirkan)', 'Fragmentasi'],
      correctIndex: 1,
      category: 'Cara Berkembang Biak',
      explanation: 'Sebagai hewan mamalia, Rusa Tutul melahirkan anaknya (vivipar) setelah masa kebuntingan sekitar 7-8 bulan.'
    },
    {
      id: 'rt_q4',
      question: 'Berdasarkan jenis makanannya, Rusa Tutul tergolong ke dalam kelompok hewan apa?',
      options: ['Karnivora', 'Herbivora (Pemakan tumbuhan)', 'Omnivora', 'Insektivora'],
      correctIndex: 1,
      category: 'Makanan',
      explanation: 'Rusa Tutul adalah pemakan tumbuhan (herbivora) seperti rumput segar, dedaunan, dan tunas pohon muda.'
    },
    {
      id: 'rt_q5',
      question: 'Hewan apakah yang sering bekerja sama (simbiosis mutualisme) dengan Rusa Tutul untuk mengawasi datangnya bahaya?',
      options: ['Monyet Langur', 'Burung Elang Jawa', 'Ikan Gurami', 'Katak Pohon'],
      correctIndex: 0,
      category: 'Fakta Unik',
      explanation: 'Monyet Langur dari dahan pohon memberi sinyal jeritan peringatan bahaya pemangsa kepada kelompok Rusa Tutul.'
    }
  ],

  rusa_biasa: [
    {
      id: 'rb_q1',
      question: 'Apa nama ilmiah yang tepat untuk Rusa Biasa / Rusa Jawa?',
      options: ['Rusa timorensis', 'Axis axis', 'Columba livia', 'Iguana iguana'],
      correctIndex: 0,
      category: 'Nama Ilmiah',
      explanation: 'Rusa Jawa / Rusa Biasa memiliki nama ilmiah Rusa timorensis (famili Cervidae).'
    },
    {
      id: 'rb_q2',
      question: 'Apa ciri fisik paling mencolok yang membedakan Rusa Biasa dewasa dengan Rusa Tutul?',
      options: ['Rusa Biasa memiliki bulu coklat keabu-abuan polos tanpa bintik', 'Rusa Biasa memiliki sayap bulu', 'Rusa Biasa bertubuh sekecil kelinci', 'Rusa Biasa tidak memiliki telinga'],
      correctIndex: 0,
      category: 'Ciri Fisik',
      explanation: 'Rusa Biasa dewasa memiliki mantel bulu coklat keabu-abuan polos tanpa motif tutul putih.'
    },
    {
      id: 'rb_q3',
      question: 'Apakah keahlian istimewa yang dimiliki oleh Rusa Biasa / Jawa saat berpindah habitat?',
      options: ['Bisa menyelam ke dasar laut', 'Sangat mahir berenang melintasi sungai dan perairan', 'Dapat berkamuflase menyerupai batu karang', 'Dapat berlari mundur secepat kilat'],
      correctIndex: 1,
      category: 'Fakta Unik',
      explanation: 'Rusa Jawa adalah perenang yang tangguh, sanggup berenang menyeberangi sungai hingga selat antarpulau.'
    },
    {
      id: 'rb_q4',
      question: 'Bagaimanakah sistem reproduksi Rusa Biasa / Jawa?',
      options: ['Bertelur di sarang ranting', 'Melahirkan (Vivipar) dengan mengandung sekitar 8-9 bulan', 'Membelah diri saat musim hujan', 'Bertelur di dalam liang tanah'],
      correctIndex: 1,
      category: 'Cara Berkembang Biak',
      explanation: 'Rusa Jawa berkembang biak dengan melahirkan anak (vivipar) setelah mengandung selama 8 hingga 9 bulan.'
    },
    {
      id: 'rb_q5',
      question: 'Manakah contoh habitat alami yang disukai oleh populasi Rusa Jawa di Indonesia?',
      options: ['Padang es salju abadi', 'Gurun pasir tandus', 'Padang savana dan hutan monsun terbuka seperti di TN Baluran', 'Laut lepas Samudra Hindia'],
      correctIndex: 2,
      category: 'Habitat',
      explanation: 'Rusa Jawa menyukai savana terbuka, tepi hutan jati, dan semak belukar monsun seperti di Jawa Timur dan Bali.'
    }
  ],

  iguana: [
    {
      id: 'ig_q1',
      question: 'Apakah nama ilmiah dari spesies Iguana Hijau?',
      options: ['Iguana iguana', 'Varanus salvator', 'Pavo muticus', 'Cygnus olor'],
      correctIndex: 0,
      category: 'Nama Ilmiah',
      explanation: 'Nama ilmiah resmi Iguana Hijau adalah Iguana iguana dari ordo Squamata.'
    },
    {
      id: 'ig_q2',
      question: 'Termasuk ke dalam kelas taksonomi hewan apakah Iguana?',
      options: ['Aves (Unggas)', 'Mamalia (Menyusui)', 'Reptilia (Hewan melata berdarah dingin)', 'Amfibia'],
      correctIndex: 2,
      category: 'Klasifikasi',
      explanation: 'Iguana adalah hewan Reptilia dengan kulit bersisik dan bersifat berdarah dingin (ektotermik).'
    },
    {
      id: 'ig_q3',
      question: 'Apa fungsi organ "mata ketiga" (parietal eye) pada ubun-ubun kepala Iguana?',
      options: ['Untuk mencium aroma buah', 'Mendeteksi bayangan predator dari udara dan perubahan cahaya matahari', 'Menghasilkan racun pertahanan', 'Mendengarkan suara serangga'],
      correctIndex: 1,
      category: 'Ciri Fisik',
      explanation: 'Mata ketiga di kepala iguana mendeteksi bayangan burung pemangsa dari langit serta membantu ritme sirkadian.'
    },
    {
      id: 'ig_q4',
      question: 'Bagaimanakah cara berkembang biak Iguana betina?',
      options: ['Vivipar (Melahirkan)', 'Ovipar (Bertelur) dengan mengubur 20-70 butir telur di tanah', 'Fragmentasi ekor', 'Bertelur di permukaan air danau'],
      correctIndex: 1,
      category: 'Cara Berkembang Biak',
      explanation: 'Iguana berkembang biak dengan bertelur (ovipar). Telur-telurnya dikubur di liang tanah hangat sampai menetas.'
    },
    {
      id: 'ig_q5',
      question: 'Apakah makanan alami utama seekor Iguana Hijau dewasa di alam bebas?',
      options: ['Daging rusa dan tikus', 'Dedaunan hijau, bunga kembang sepatu, tunas, dan buah lunak (Herbivora)', 'Ikan hiu dan kepiting', 'Bangkai hewan busuk'],
      correctIndex: 1,
      category: 'Makanan',
      explanation: 'Iguana Hijau adalah herbivora (folivora) murni yang menyukai daun hijau segar, tunas muda, dan bunga.'
    }
  ],

  merak: [
    {
      id: 'mk_q1',
      question: 'Apakah nama ilmiah untuk Burung Merak Hijau yang endemik di kawasan Asia Tenggara termasuk Jawa?',
      options: ['Pavo muticus', 'Pavo cristatus', 'Axis axis', 'Columba livia'],
      correctIndex: 0,
      category: 'Nama Ilmiah',
      explanation: 'Burung Merak Hijau memiliki nama ilmiah Pavo muticus, sedangkan Merak Biru asal India adalah Pavo cristatus.'
    },
    {
      id: 'mk_q2',
      question: 'Mengapa bulu ekor Burung Merak jantan berkilau hijau-biru metalik memukau saat terpapar cahaya?',
      options: ['Karena dilumuri minyak fosfor bercahaya', 'Akibat warna struktural kristal fotonik mikroskopis yang membiaskan cahaya', 'Karena banyak memakan serangga berkilap', 'Hanya ilusi kamera digital'],
      correctIndex: 1,
      category: 'Ciri Fisik',
      explanation: 'Kemilau bulu merak dihasilkan dari warna struktural kisi kristal mikroskopis yang membiaskan pantulan cahaya matahari.'
    },
    {
      id: 'mk_q3',
      question: 'Bagaimanakah perkembangbiakan Burung Merak berlangsung?',
      options: ['Ovipar (Bertelur)', 'Vivipar (Melahirkan anak)', 'Ovovivipar', 'Membelah diri'],
      correctIndex: 0,
      category: 'Cara Berkembang Biak',
      explanation: 'Sebagai anggota kelas Aves, Burung Merak bertelur (ovipar) sebanyak 3-6 butir dan mengeraminya selama sekitar 28 hari.'
    },
    {
      id: 'mk_q4',
      question: 'Berdasarkan variasi makanannya, Burung Merak dikelompokkan ke dalam kategori apa?',
      options: ['Herbivora murni', 'Karnivora murni', 'Omnivora (Pemakan biji, pucuk daun, dan serangga/reptil kecil)', 'Piscivora murni'],
      correctIndex: 2,
      category: 'Makanan',
      explanation: 'Burung Merak adalah omnivora yang menyantap biji-bijian, pucuk tanaman, cacing, jangkrik, hingga kadal kecil.'
    },
    {
      id: 'mk_q5',
      question: 'Apakah fungsi utama merak jantan melebarkan dan menggetarkan bulu ekornya yang berbentuk kipas raksasa?',
      options: ['Membantu terbang tinggi menembus awan', 'Ritual memikat perhatian merak betina saat musim kawin', 'Menakut-nakuti hembusan angin malam', 'Menyerap hawa dingin'],
      correctIndex: 1,
      category: 'Fakta Unik',
      explanation: 'Merak jantan memekarkan ekor raksasanya (courtship display) untuk mempesona merak betina dalam memilih pasangan terbaik.'
    }
  ],

  burung_dara: [
    {
      id: 'bd_q1',
      question: 'Apakah nama ilmiah internasional untuk Burung Dara / Merpati Batu?',
      options: ['Columba livia', 'Streptopelia bitorquata', 'Pavo muticus', 'Cygnus olor'],
      correctIndex: 0,
      category: 'Nama Ilmiah',
      explanation: 'Nama ilmiah resmi Burung Dara atau Merpati Karang adalah Columba livia dari famili Columbidae.'
    },
    {
      id: 'bd_q2',
      question: 'Bagaimanakah kemampuan navigasi Burung Dara dapat menentukan arah pulang dari jarak ribuan kilometer?',
      options: ['Mengingat nama gedung perkotaan', 'Memanfaatkan medan magnet bumi (magnetoreception) dan orientasi matahari', 'Mengandalkan bau asap masakan', 'Mengikuti arah tiupan angin laut'],
      correctIndex: 1,
      category: 'Fakta Unik',
      explanation: 'Burung Dara memiliki indra magnetoreception alami yang peka terhadap medan magnet bumi untuk navigasi pulang (homing).'
    },
    {
      id: 'bd_q3',
      question: 'Apakah nutrisi alami unik yang diproduksi oleh tembolok induk Burung Dara untuk menyuapi bayinya?',
      options: ['Susu tembolok (Crop milk)', 'Madu bunga teratai', 'Air ludah bergetah', 'Enzim empedu manis'],
      correctIndex: 0,
      category: 'Cara Berkembang Biak',
      explanation: 'Induk Burung Dara jantan dan betina memproduksi cairan kaya protein dan lemak bernama crop milk (susu tembolok).'
    },
    {
      id: 'bd_q4',
      question: 'Berapa butir telur yang umumnya diletakkan oleh induk Burung Dara dalam satu kali masa bertelur?',
      options: ['12 butir', '2 butir', '25 butir', 'Hanya 1 butir per 10 tahun'],
      correctIndex: 1,
      category: 'Cara Berkembang Biak',
      explanation: 'Hampir seluruh spesies Burung Dara menghasilkan 2 butir telur putih yang dierami bergantian oleh induknya.'
    },
    {
      id: 'bd_q5',
      question: 'Apakah jenis makanan utama bagi Burung Dara di habitat alam maupun perkotaan?',
      options: ['Daging sapi rebus', 'Biji-bijian, jagung pipil, beras, dan gandum (Granivora)', 'Ikan bandeng segar', 'Buah kelapa bulat'],
      correctIndex: 1,
      category: 'Makanan',
      explanation: 'Burung Dara adalah granivora (pemakan biji-bijian) seperti jagung, beras, gandum, dan kacang-kacangan kecil.'
    }
  ],

  angsa: [
    {
      id: 'ag_q1',
      question: 'Apakah nama ilmiah resmi dari Angsa Putih (Mute Swan)?',
      options: ['Cygnus olor', 'Anas platyrhynchos', 'Pavo cristatus', 'Axis axis'],
      correctIndex: 0,
      category: 'Nama Ilmiah',
      explanation: 'Nama ilmiah untuk Angsa Putih adalah Cygnus olor dari famili Anatidae.'
    },
    {
      id: 'ag_q2',
      question: 'Apakah ciri khas bentuk leher dan paruh pada Angsa Putih (Cygnus olor)?',
      options: ['Leher pendek kaku dengan paruh hijau', 'Leher melengkung anggun berbentuk huruf "S" dan paruh oranye berbungkul hitam', 'Paruh melengkung seperti elang', 'Leher berkantung besar seperti pelikan'],
      correctIndex: 1,
      category: 'Ciri Fisik',
      explanation: 'Angsa Cygnus olor memiliki leher berbentuk "S" yang sangat anggun dan paruh jingga berbungkul hitam di pangkalnya.'
    },
    {
      id: 'ag_q3',
      question: 'Mengapa sepasang Angsa sering diabadikan sebagai simbol cinta abadi di berbagai belahan dunia?',
      options: ['Karena angsa hanya terbang saat malam purnama', 'Karena mereka bermonogami (berpasangan setia seumur hidup) dan lehernya dapat membentuk siluet hati', 'Karena angsa makan kelopak mawar merah', 'Karena mereka hidup selama 200 tahun'],
      correctIndex: 1,
      category: 'Fakta Unik',
      explanation: 'Angsa setia berpasangan seumur hidup (monogami). Saat saling berdekatan, lekukan lehernya membentuk pola hati.'
    },
    {
      id: 'ag_q4',
      question: 'Bagaimanakah cara berkembang biak Angsa Putih di perairan?',
      options: ['Melahirkan di dalam sarang bawah air', 'Bertelur (Ovipar) sebanyak 4-7 butir di atas sarang apung tanaman air', 'Membelah diri menjadi dua', 'Meneteskan spora'],
      correctIndex: 1,
      category: 'Cara Berkembang Biak',
      explanation: 'Angsa berkembang biak secara bertelur (ovipar). Mereka membuat sarang apung tumpukan ranting di tepian danau.'
    },
    {
      id: 'ag_q5',
      question: 'Manakah jenis makanan yang dicari Angsa dengan cara membenamkan lehernya ke dalam air danau?',
      options: ['Tanaman air, akar teratai, ganggang, dan serangga air kecil', 'Daging kambing beku', 'Batu karang keras', 'Pohon pinus kering'],
      correctIndex: 0,
      category: 'Makanan',
      explanation: 'Angsa membenamkan leher panjangnya ke dalam air untuk mencabut tanaman air, akar teratai, ganggang, dan moluska kecil.'
    }
  ],

  ayam: [
    {
      id: 'ay_q1',
      question: 'Apakah nama ilmiah dari Ayam peliharaan?',
      options: ['Gallus gallus domesticus', 'Anas platyrhynchos', 'Pavo muticus', 'Columba livia'],
      correctIndex: 0,
      category: 'Nama Ilmiah',
      explanation: 'Ayam peliharaan memiliki nama ilmiah Gallus gallus domesticus dan berasal dari famili Phasianidae.'
    },
    {
      id: 'ay_q2',
      question: 'Berapa hari lama masa pengeraman telur Ayam hingga menetas?',
      options: ['7 hari', '21 hari', '45 hari', '60 hari'],
      correctIndex: 1,
      category: 'Cara Berkembang Biak',
      explanation: 'Induk ayam mengerami telurnya secara ovipar selama sekitar 21 hari hingga menetas.'
    },
    {
      id: 'ay_q3',
      question: 'Berdasarkan jenis makanannya, Ayam tergolong ke dalam hewan apa?',
      options: ['Karnivora murni', 'Omnivora (pemakan biji-bijian, tumbuhan, dan serangga/cacing)', 'Piscivora', 'Herbivora murni'],
      correctIndex: 1,
      category: 'Makanan',
      explanation: 'Ayam adalah omnivora yang memakan biji-bijian, jagung, dedaunan, cacing, serta serangga kecil.'
    }
  ],

  bebek: [
    {
      id: 'bb_q1',
      question: 'Mengapa bulu Bebek tidak basah kuyup saat berenang lama di air?',
      options: ['Karena bulunya terbuat dari plastik', 'Karena dilapisi minyak alami anti-air dari kelenjar uropigial', 'Karena bebek tidak menyentuh air', 'Karena air menguap seketika'],
      correctIndex: 1,
      category: 'Fakta Unik',
      explanation: 'Bebek melapisi bulunya dengan minyak dari kelenjar uropigial di pangkal ekor sehingga bersifat kedap air.'
    },
    {
      id: 'bb_q2',
      question: 'Apa fungsi kaki berselaput yang dimiliki oleh Bebek?',
      options: ['Untuk memanjat pohon tinggi', 'Membantu mendayung dan berenang cepat di air', 'Untuk menggali batu karang', 'Untuk menangkap burung di udara'],
      correctIndex: 1,
      category: 'Ciri Fisik',
      explanation: 'Selaput di antara jari kaki bebek bekerja seperti dayung yang mendorong tubuhnya dengan efisien saat berenang.'
    },
    {
      id: 'bb_q3',
      question: 'Apakah nama ilmiah dari Bebek domestik?',
      options: ['Anas platyrhynchos domesticus', 'Cygnus olor', 'Gallus gallus domesticus', 'Columba livia'],
      correctIndex: 0,
      category: 'Nama Ilmiah',
      explanation: 'Nama ilmiah Bebek domestik adalah Anas platyrhynchos domesticus dari famili Anatidae.'
    }
  ]
};

