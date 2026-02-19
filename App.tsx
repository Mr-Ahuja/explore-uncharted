import React from 'react';
import {SafeAreaView, StatusBar, StyleSheet} from 'react-native';
import GalleryScreen from './src/screens/GalleryScreen';
import {theme} from './src/theme';

const App = () => {
  return (
    <SafeAreaView style={styles.container}>
      <StatusBar barStyle="light-content" backgroundColor={theme.bg} />
      <GalleryScreen />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.bg,
  },
});

export default App;
