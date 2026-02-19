import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Modal,
  Pressable,
  SectionList,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import CameraRoll from '@react-native-camera-roll/camera-roll';
import {
  PERMISSIONS,
  RESULTS,
  requestMultiple,
} from 'react-native-permissions';
import {theme} from '../theme';

type PhotoItem = {
  uri: string;
  timestamp: number;
  location?: {latitude: number; longitude: number} | null;
};

type DateGroup = {
  date: string;
  photos: PhotoItem[];
};

type LocationSection = {
  title: string;
  count: number;
  data: DateGroup[];
};

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

const reverseGeocode = async (lat: number, lon: number) => {
  const url = `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lon}&format=json`;
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'ExploreUncharted/1.0 (photos-app)',
    },
  });
  if (!res.ok) {
    throw new Error('Geocode failed');
  }
  const data = await res.json();
  const address = data?.address || {};
  return (
    address.city ||
    address.town ||
    address.village ||
    address.state ||
    address.country ||
    'Unknown Location'
  );
};

const GalleryScreen = () => {
  const [isLoading, setIsLoading] = useState(true);
  const [isGeocoding, setIsGeocoding] = useState(false);
  const [progress, setProgress] = useState({loaded: 0, total: 0});
  const [sections, setSections] = useState<LocationSection[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [selectedUri, setSelectedUri] = useState<string | null>(null);

  const queueRef = useRef<{key: string; lat: number; lon: number; resolve: (v: string) => void}[]>([]);
  const processingRef = useRef(false);
  const geocodeCache = useRef<Map<string, string>>(new Map());

  const processQueue = useCallback(async () => {
    if (processingRef.current) {
      return;
    }
    processingRef.current = true;
    while (queueRef.current.length) {
      const item = queueRef.current.shift();
      if (!item) {
        continue;
      }
      try {
        const name = await reverseGeocode(item.lat, item.lon);
        geocodeCache.current.set(item.key, name);
        item.resolve(name);
      } catch (e) {
        geocodeCache.current.set(item.key, 'Unknown Location');
        item.resolve('Unknown Location');
      }
      await sleep(1100);
    }
    processingRef.current = false;
  }, []);

  const enqueueGeocode = useCallback(
    (lat: number, lon: number) => {
      const key = `${lat.toFixed(4)},${lon.toFixed(4)}`;
      const cached = geocodeCache.current.get(key);
      if (cached) {
        return Promise.resolve(cached);
      }
      return new Promise<string>(resolve => {
        queueRef.current.push({key, lat, lon, resolve});
        processQueue();
      });
    },
    [processQueue],
  );

  const formatDate = (timestamp: number) => {
    const date = new Date(timestamp * 1000);
    return date.toISOString().slice(0, 10);
  };

  const requestPermissions = useCallback(async () => {
    const results = await requestMultiple([
      PERMISSIONS.ANDROID.READ_MEDIA_IMAGES,
      PERMISSIONS.ANDROID.READ_EXTERNAL_STORAGE,
      PERMISSIONS.ANDROID.ACCESS_MEDIA_LOCATION,
    ]);

    const granted = (permission: string) => {
      const status = results[permission as keyof typeof results];
      return status === RESULTS.GRANTED || status === RESULTS.LIMITED;
    };

    const canReadImages =
      granted(PERMISSIONS.ANDROID.READ_MEDIA_IMAGES) ||
      granted(PERMISSIONS.ANDROID.READ_EXTERNAL_STORAGE);

    return canReadImages;
  }, []);

  const loadPhotos = useCallback(async () => {
    setIsLoading(true);
    setErrorMessage(null);
    setSections([]);
    setProgress({loaded: 0, total: 0});

    const hasPermission = await requestPermissions();
    if (!hasPermission) {
      setErrorMessage('Permission denied. Please allow access to your photos.');
      setIsLoading(false);
      return;
    }

    let allPhotos: PhotoItem[] = [];
    let hasNext = true;
    let cursor: string | undefined;

    while (hasNext) {
      const response = await CameraRoll.getPhotos({
        first: 500,
        after: cursor,
        assetType: 'Photos',
        include: ['location'],
      });

      const edges = response.edges || [];
      const batch = edges.map(edge => ({
        uri: edge.node.image.uri,
        timestamp: edge.node.timestamp,
        location: edge.node.location,
      }));

      allPhotos = allPhotos.concat(batch);

      const loaded = allPhotos.length;
      const totalEstimate = response.page_info?.total || loaded + (response.page_info?.has_next_page ? 500 : 0);
      setProgress({loaded, total: totalEstimate});

      hasNext = response.page_info?.has_next_page;
      cursor = response.page_info?.end_cursor;
    }

    if (!allPhotos.length) {
      setSections([]);
      setIsLoading(false);
      return;
    }

    setIsGeocoding(true);

    const locationNameMap = new Map<string, string>();

    for (const photo of allPhotos) {
      if (photo.location?.latitude && photo.location?.longitude) {
        const name = await enqueueGeocode(photo.location.latitude, photo.location.longitude);
        const key = `${photo.location.latitude.toFixed(4)},${photo.location.longitude.toFixed(4)}`;
        locationNameMap.set(key, name);
      }
    }

    const locationGroups = new Map<string, PhotoItem[]>();

    allPhotos.forEach(photo => {
      let locationName = 'Unknown Location';
      if (photo.location?.latitude && photo.location?.longitude) {
        const key = `${photo.location.latitude.toFixed(4)},${photo.location.longitude.toFixed(4)}`;
        locationName = locationNameMap.get(key) || 'Unknown Location';
      }
      const existing = locationGroups.get(locationName) || [];
      existing.push(photo);
      locationGroups.set(locationName, existing);
    });

    const nextSections: LocationSection[] = [];

    locationGroups.forEach((photos, location) => {
      const dateGroups = new Map<string, PhotoItem[]>();
      photos.forEach(photo => {
        const date = formatDate(photo.timestamp);
        const existing = dateGroups.get(date) || [];
        existing.push(photo);
        dateGroups.set(date, existing);
      });

      const data: DateGroup[] = Array.from(dateGroups.entries())
        .sort((a, b) => (a[0] < b[0] ? 1 : -1))
        .map(([date, items]) => ({
          date,
          photos: items,
        }));

      nextSections.push({
        title: location,
        count: photos.length,
        data,
      });
    });

    nextSections.sort((a, b) => b.count - a.count);

    setSections(nextSections);
    setIsGeocoding(false);
    setIsLoading(false);
  }, [enqueueGeocode, requestPermissions]);

  useEffect(() => {
    loadPhotos();
  }, [loadPhotos]);

  const renderPhoto = useCallback(({item}: {item: PhotoItem}) => {
    return (
      <Pressable onPress={() => setSelectedUri(item.uri)}>
        <Image source={{uri: item.uri}} style={styles.thumbnail} />
      </Pressable>
    );
  }, []);

  const renderDateGroup = useCallback(({item}: {item: DateGroup}) => {
    return (
      <View>
        <Text style={styles.dateHeader}>
          {item.date} · {item.photos.length} photos
        </Text>
        <FlatList
          data={item.photos}
          keyExtractor={(photo, index) => `${photo.uri}-${index}`}
          renderItem={renderPhoto}
          numColumns={4}
          scrollEnabled={false}
        />
      </View>
    );
  }, [renderPhoto]);

  const progressRatio = useMemo(() => {
    if (!progress.total) {
      return 0;
    }
    return Math.min(1, progress.loaded / progress.total);
  }, [progress]);

  if (isLoading) {
    return (
      <View style={styles.loadingContainer}>
        <Text style={styles.loadingText}>
          Loading photos... ({progress.loaded}/{progress.total || progress.loaded})
        </Text>
        <View style={styles.progressBar}>
          <View style={[styles.progressFill, {width: `${progressRatio * 100}%`}]} />
        </View>
        <Text style={styles.loadingSubtext}>
          {isGeocoding ? 'Reading location data...' : 'Scanning your library...'}
        </Text>
        <ActivityIndicator color={theme.accent} style={{marginTop: 16}} />
      </View>
    );
  }

  if (errorMessage) {
    return (
      <View style={styles.emptyContainer}>
        <Text style={styles.emptyTitle}>No access to photos</Text>
        <Text style={styles.emptySubtitle}>{errorMessage}</Text>
        <Pressable onPress={loadPhotos} style={styles.retryButton}>
          <Text style={styles.retryText}>Retry</Text>
        </Pressable>
      </View>
    );
  }

  if (!sections.length) {
    return (
      <View style={styles.emptyContainer}>
        <Text style={styles.emptyTitle}>No photos found</Text>
        <Text style={styles.emptySubtitle}>Your gallery looks empty.</Text>
        <Pressable onPress={loadPhotos} style={styles.retryButton}>
          <Text style={styles.retryText}>Reload</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <SectionList
        sections={sections}
        keyExtractor={(item, index) => `${item.date}-${index}`}
        renderItem={renderDateGroup}
        renderSectionHeader={({section}) => (
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>📍 {section.title}</Text>
            <Text style={styles.sectionSubtitle}>{section.count} photos</Text>
          </View>
        )}
      />

      <Modal visible={!!selectedUri} transparent onRequestClose={() => setSelectedUri(null)}>
        <Pressable style={styles.lightbox} onPress={() => setSelectedUri(null)}>
          {selectedUri && (
            <Image source={{uri: selectedUri}} style={styles.lightboxImage} resizeMode="contain" />
          )}
        </Pressable>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.bg,
  },
  sectionHeader: {
    backgroundColor: theme.surface,
    padding: 14,
    borderBottomWidth: 1,
    borderBottomColor: theme.border,
  },
  sectionTitle: {
    color: theme.text,
    fontSize: 16,
    fontWeight: '700',
  },
  sectionSubtitle: {
    color: theme.textDim,
    fontSize: 12,
    marginTop: 2,
  },
  dateHeader: {
    color: theme.textDim,
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 1,
    textTransform: 'uppercase',
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  thumbnail: {
    width: 100,
    height: 100,
    borderRadius: 4,
    margin: 2,
  },
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.bg,
    paddingHorizontal: 24,
  },
  loadingText: {
    color: theme.text,
    fontSize: 16,
    fontWeight: '600',
  },
  loadingSubtext: {
    color: theme.textDim,
    marginTop: 10,
  },
  progressBar: {
    height: 4,
    width: '80%',
    backgroundColor: theme.surface2,
    borderRadius: 2,
    overflow: 'hidden',
    marginTop: 16,
  },
  progressFill: {
    height: '100%',
    backgroundColor: theme.accent,
  },
  emptyContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.bg,
    paddingHorizontal: 24,
  },
  emptyTitle: {
    color: theme.text,
    fontSize: 18,
    fontWeight: '600',
  },
  emptySubtitle: {
    color: theme.textDim,
    marginTop: 8,
    textAlign: 'center',
  },
  retryButton: {
    marginTop: 16,
    paddingHorizontal: 20,
    paddingVertical: 10,
    backgroundColor: theme.surface,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: theme.border,
  },
  retryText: {
    color: theme.accent,
    fontWeight: '600',
  },
  lightbox: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.95)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  lightboxImage: {
    width: '100%',
    height: '100%',
  },
});

export default GalleryScreen;
